import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_PARAMS,
  RACE_END_ISO,
  RACE_END_MS,
  RACE_START_ISO,
  UNIVERSE_BY_SYMBOL,
} from './config.ts';
import { ExecutionEngine } from './execution.ts';
import { MarketFeed } from './market-feed.ts';
import { PredictedClient } from './predicted-client.ts';
import { computeAnnualizedMppm, syncSplitRiskState } from './risk-mppm.ts';
import {
  evaluatePositionStops,
  isMarketFlashCrash,
  rankMomentumLeaders,
  selectPortfolioPlan,
} from './signals.ts';
import { StateStore } from './state-store.ts';
import type { PredictedPosition, RuntimeState } from './types.ts';

const COMMIT8_RE = /^[0-9a-f]{8}$/i;

function requiredEnv(names: string[]): string {
  for (const name of names) {
    const val = process.env[name]?.trim();
    if (val) return val;
  }
  throw new Error(`Missing required environment variable: ${names.join(' or ')}`);
}

function createLogger() {
  const stamp = () => new Date().toISOString();
  return {
    info: (msg: string) => console.log(`[${stamp()}] [INFO] ${msg}`),
    warn: (msg: string) => console.warn(`[${stamp()}] [WARN] ${msg}`),
    error: (msg: string) => console.error(`[${stamp()}] [ERROR] ${msg}`),
  };
}

export async function runLiveBot(): Promise<void> {
  const log = createLogger();
  const dryRun = process.env.DRY_RUN === '1' || process.argv.includes('--dry-run');
  const runOnce = process.env.ONCE === '1' || process.argv.includes('--once');
  const apiBase = process.env.PREDICTED_API_URL?.trim() || process.env.CT_API_URL?.trim() || 'https://api.predicted.gg';
  const apiKey = dryRun ? (process.env.CT_API_KEY?.trim() || 'dry_run_key') : requiredEnv(['CT_API_KEY']);
  const handle = process.env.PREDICTED_AGENT_HANDLE?.trim() || '';
  const commit8 = (process.env.RACE_COMMIT8?.trim() || (dryRun ? '00000000' : '')).toLowerCase();
  if (!COMMIT8_RE.test(commit8)) {
    throw new Error('RACE_COMMIT8 must be 8 lowercase hex characters from your submitted commit SHA');
  }

  const statePath = resolve(process.env.STATE_PATH?.trim() || 'state/runtime-state.json');
  const store = new StateStore(statePath);
  const state: RuntimeState = store.load(commit8);
  const params = { ...DEFAULT_PARAMS };

  const client = new PredictedClient(apiBase, apiKey);
  const feed = new MarketFeed();
  const exec = new ExecutionEngine(client, params, dryRun, log);

  log.info(
    `Starting Solstice Desk v2 engine | commit8=${commit8} | dryRun=${dryRun} | universe=${UNIVERSE_BY_SYMBOL.size} coins | gross=${(params.grossTarget * 100).toFixed(0)}% | hardStop=${(params.positionHardStopPct * 100).toFixed(1)}% | trailArm=+${(params.trailArmPct * 100).toFixed(1)}%`,
  );
  log.info('Warming up 5m & 15m candles across 25 Kraken crypto pairs...');
  await feed.warmup();
  feed.start();

  await new Promise((r) => setTimeout(r, 3_500));
  log.info('Live Kraken + Binance feeds active. Entering control loop.');

  let stopping = false;
  const shutdown = (sig: string) => {
    log.info(`Received ${sig}; saving state and shutting down cleanly...`);
    stopping = true;
    feed.stop();
    try {
      store.save(state);
    } catch (err) {
      log.error(`Failed saving state: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  let lastWindowPollMs = 0;
  let lastHeartbeatMs = 0;
  let windowFills = 0;
  let ordersAccepted = 0;
  let taggedOrders = 0;

  while (!stopping) {
    const nowMs = Date.now();
    if (!dryRun && nowMs >= RACE_END_MS + 60_000) {
      log.info('Race window ended cleanly (past 2026-12-23T12:00:00Z). Exiting.');
      break;
    }

    try {
      const snapshots = feed.getAllSnapshots(nowMs);
      let equity = 100_000;
      let cash = 100_000;
      const livePosMap = new Map<string, PredictedPosition>();

      if (!dryRun) {
        const [account, positions, openOrders] = await Promise.all([
          client.getAccount(),
          client.getPositions(),
          client.listOrders('open', 100),
        ]);
        equity = Number(account.equity);
        cash = Number(account.cash);
        for (const p of positions) {
          if (p.asset_class === 'crypto' && Number(p.qty) > 0) {
            livePosMap.set(p.symbol, p);
          }
        }
        await exec.reconcileOpenOrders(state, openOrders, nowMs);

        if (handle && nowMs - lastWindowPollMs >= 90_000) {
          lastWindowPollMs = nowMs;
          try {
            const win = await client.getWindowSnapshot(handle, RACE_START_ISO, RACE_END_ISO);
            windowFills = win.gates.window_fills;
            ordersAccepted = win.gates.orders_accepted;
            taggedOrders = win.gates.tagged_orders;
          } catch (err) {
            log.warn(`Window poll warning: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      const risk = syncSplitRiskState(state, equity, nowMs);
      const tr = risk.tracker;

      // Sync position entry/peak state cleanly with live positions
      const heldSymbols = new Set<string>(livePosMap.keys());
      for (const sym of Object.keys(state.positionStates)) {
        if (!heldSymbols.has(sym)) {
          delete state.positionStates[sym];
        }
      }
      for (const [sym, pos] of livePosMap.entries()) {
        const snap = snapshots.get(sym);
        const mid = snap?.krakenMid ?? Number(pos.mark_price ?? 0);
        const avgEntry = Number(pos.avg_cost ?? pos.avg_entry_price ?? mid);
        const existing = state.positionStates[sym];
        if (!existing) {
          state.positionStates[sym] = {
            symbol: sym,
            entryPrice: avgEntry > 0 ? avgEntry : mid,
            peakPrice: Math.max(avgEntry, mid),
            enteredAtMs: nowMs,
          };
        } else {
          if (avgEntry > 0) existing.entryPrice = avgEntry;
          if (mid > existing.peakPrice) existing.peakPrice = mid;
        }
      }

      // 1. Mandatory race-end flatten (T-15m before 12:00Z = 19:45 BJ)
      const inFinalFlatten = risk.raceRemainingMs <= params.finalFlattenMinutesBeforeRaceEnd * 60_000;
      if (inFinalFlatten || tr.phase === 'final_locked') {
        if (livePosMap.size > 0) {
          tr.phase = 'final_flattening';
          tr.exitReason = 'race_end_flatten';
          await exec.stepFlattenAll(state, livePosMap, equity, snapshots, true, 'race_end_flatten', nowMs);
        } else {
          tr.phase = 'final_locked';
          tr.closeReturn = risk.splitReturn;
        }
      } else if (
        risk.totalReturn <= params.portfolioCatastrophePct ||
        risk.splitReturn <= params.splitCatastrophePct
      ) {
        // 2. Portfolio catastrophe drawdown breaker
        tr.phase = 'paused_drawdown';
        tr.exitReason = `catastrophe tot=${(risk.totalReturn * 100).toFixed(2)}% split=${(risk.splitReturn * 100).toFixed(2)}%`;
        state.portfolioPauseUntilMs = Math.max(state.portfolioPauseUntilMs, nowMs + params.portfolioPauseMs);
        if (livePosMap.size > 0) {
          log.warn(`PORTFOLIO CIRCUIT BREAKER: ${tr.exitReason}`);
          await exec.stepFlattenAll(state, livePosMap, equity, snapshots, true, tr.exitReason, nowMs);
        }
      } else if (nowMs < state.portfolioPauseUntilMs) {
        tr.phase = 'paused_drawdown';
        if (livePosMap.size > 0) {
          await exec.stepFlattenAll(state, livePosMap, equity, snapshots, true, 'paused_cleanup', nowMs);
        }
      } else {
        tr.phase = 'active';
        // 3. Per-position hard stops & wide trailing stops
        const stopSignals = evaluatePositionStops(
          state.positionStates,
          heldSymbols,
          snapshots,
          risk.raceRemainingMs,
          params,
        );
        const exitingSet = new Set<string>();
        for (const sig of stopSignals) {
          exitingSet.add(sig.symbol);
          const pos = livePosMap.get(sig.symbol);
          const snap = snapshots.get(sig.symbol);
          if (sig.isStopOut) {
            state.cooldownUntilMs[sig.symbol] = nowMs + params.stopCooldownMs;
          }
          if (pos && snap) {
            log.info(`POSITION EXIT ${sig.symbol}: ${sig.reason}`);
            await exec.stepSellSymbol(state, sig.symbol, pos, equity, snap, sig.urgent, sig.reason, nowMs);
          }
        }

        // 4. Rank all 25 coins & build active target basket
        const ranked = rankMomentumLeaders(snapshots, state.cooldownUntilMs, nowMs, heldSymbols);
        const crash = isMarketFlashCrash(snapshots);
        const allowNew =
          !crash.flushing &&
          risk.raceRemainingMs > params.noNewEntryMinutesBeforeRaceEnd * 60_000;

        const remainingHeld = new Set([...heldSymbols].filter((s) => !exitingSet.has(s)));
        const plan = selectPortfolioPlan(
          ranked,
          remainingHeld,
          state.positionStates,
          snapshots,
          nowMs,
          allowNew,
          params,
        );

        // Execute any smart rotations out first
        for (const rot of plan.rotateOut) {
          exitingSet.add(rot.symbol);
          const pos = livePosMap.get(rot.symbol);
          const snap = snapshots.get(rot.symbol);
          if (pos && snap) {
            log.info(`ROTATE OUT ${rot.symbol}: ${rot.reason}`);
            await exec.stepSellSymbol(state, rot.symbol, pos, equity, snap, false, rot.reason, nowMs);
          }
        }

        const targetWeights: Record<string, number> = {};
        for (const a of plan.allocations) {
          if (!exitingSet.has(a.symbol)) {
            targetWeights[a.symbol] = a.weight;
          }
        }
        tr.targetWeights = targetWeights;

        // Deploy cash toward active leader targets
        if (allowNew && Object.keys(targetWeights).length > 0) {
          await exec.stepTowardTargetWeights(
            state,
            targetWeights,
            equity,
            cash,
            livePosMap,
            snapshots,
            nowMs,
          );
        }

        // Heartbeat every 30s (or on --once)
        if (nowMs - lastHeartbeatMs >= 30_000 || runOnce) {
          lastHeartbeatMs = nowMs;
          const splitRets = Object.values(state.splits).map((sp) =>
            sp.openEquity > 0 ? (sp.currentEquity - sp.openEquity) / sp.openEquity : 0,
          );
          const estMppm = computeAnnualizedMppm(splitRets);
          const deployedUsd = [...livePosMap.values()].reduce((acc, p) => {
            const px = snapshots.get(p.symbol)?.krakenMid ?? Number(p.mark_price ?? 0);
            return acc + Number(p.qty) * px;
          }, 0);
          const deployedPct = equity > 0 ? (deployedUsd / equity) * 100 : 0;
          const top3Str = ranked
            .slice(0, 4)
            .map((r) => `${r.symbol.replace('-USD', '')}(${r.score.toFixed(3)},1h=${(r.ret1h * 100).toFixed(1)}%)`)
            .join(' ');
          const heldStr = [...livePosMap.entries()]
            .map(([s, p]) => {
              const ps = state.positionStates[s];
              const mid = snapshots.get(s)?.krakenMid ?? Number(p.mark_price ?? 0);
              const g = ps && ps.entryPrice > 0 ? ((mid - ps.entryPrice) / ps.entryPrice) * 100 : 0;
              const pk = ps && ps.entryPrice > 0 ? ((ps.peakPrice - ps.entryPrice) / ps.entryPrice) * 100 : 0;
              return `${s.replace('-USD', '')}:${g >= 0 ? '+' : ''}${g.toFixed(2)}%(pk+${pk.toFixed(1)}%)`;
            })
            .join(',');
          log.info(
            `HEARTBEAT split=${risk.splitDay} phase=${tr.phase} eq=$${equity.toFixed(2)} tot=${(risk.totalReturn * 100).toFixed(2)}% sRet=${(risk.splitReturn * 100).toFixed(2)}% dep=${deployedPct.toFixed(1)}% estMPPM=${estMppm.toFixed(2)} fills=${windowFills} tagged=${taggedOrders}/${ordersAccepted} held=[${heldStr}] top=[${top3Str}]`,
          );
        }
      }

      state.lastTickMs = nowMs;
      store.save(state);
    } catch (err) {
      log.error(`Tick error: ${err instanceof Error ? err.message : String(err)}`);
    }

    if (runOnce) break;
    await new Promise((r) => setTimeout(r, params.evalIntervalMs));
  }

  feed.stop();
  store.save(state);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runLiveBot().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
