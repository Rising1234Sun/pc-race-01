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
import {
  computeAnnualizedMppm,
  computePositionNotional,
  needsActivityComplianceFill,
  updateSplitRiskContext,
} from './risk-mppm.ts';
import { computeMacroRegime, evaluateEntrySignals, evaluatePositionExit } from './signals.ts';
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
    `Starting Meridian Digital engine | commit8=${commit8} | dryRun=${dryRun} | universe=${UNIVERSE_BY_SYMBOL.size} symbols | state=${statePath}`,
  );
  log.info('Warming up historical 5m & 15m candles across universe...');
  await feed.warmup();
  feed.start();

  // Wait briefly for WebSocket snapshots to populate Kraken L2 + Binance Futures
  await new Promise((r) => setTimeout(r, 3_500));
  log.info('WebSocket streams active. Entering live evaluation loop.');

  let stopping = false;
  const shutdown = (sig: string) => {
    log.info(`Received ${sig}; saving state and shutting down cleanly...`);
    stopping = true;
    feed.stop();
    try {
      store.save(state);
    } catch (err) {
      log.error(`Failed saving state on exit: ${err instanceof Error ? err.message : String(err)}`);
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
      log.info('Race window ended cleanly (past 2026-12-23T12:00:00Z). Exiting daemon.');
      break;
    }

    try {
      const snapshots = feed.getAllSnapshots(nowMs);
      let equity = 100_000;
      let cash = 100_000;
      let livePositions: PredictedPosition[] = [];

      if (!dryRun) {
        const [account, positions, openOrders] = await Promise.all([
          client.getAccount(),
          client.getPositions(),
          client.listOrders('open', 100),
        ]);
        equity = Number(account.equity);
        cash = Number(account.cash);
        livePositions = positions;

        // Reconcile pending orders & cancel stale resting limits
        await exec.reconcileOpenOrders(state, openOrders, snapshots, nowMs);

        // Refresh official window telemetry every 90s (if handle configured)
        if (handle && nowMs - lastWindowPollMs >= 90_000) {
          lastWindowPollMs = nowMs;
          try {
            const win = await client.getWindowSnapshot(handle, RACE_START_ISO, RACE_END_ISO);
            windowFills = win.gates.window_fills;
            ordersAccepted = win.gates.orders_accepted;
            taggedOrders = win.gates.tagged_orders;
          } catch (err) {
            log.warn(`Window snapshot poll warning: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
      }

      const livePosMap = exec.reconcilePositions(state, livePositions, snapshots, nowMs);
      const splitCtx = updateSplitRiskContext(state, equity, nowMs, params);
      const macro = computeMacroRegime(snapshots, (sym) => feed.getCandles15m(sym), params);

      // 1. Evaluate exits on all live positions
      for (const [symbol, pos] of livePosMap.entries()) {
        const snap = snapshots.get(symbol);
        const meta = state.positions[symbol];
        if (!snap || !meta || snap.stale) continue;

        const exitDec = evaluatePositionExit(
          meta,
          snap,
          nowMs,
          splitCtx.remainingMs,
          splitCtx.ratchetTriggered,
          meta.trimmed,
          params,
        );
        if (exitDec.action === 'full_exit') {
          await exec.submitSellExit(state, pos, snap, 1.0, exitDec.urgent, exitDec.reason, nowMs);
        } else if (exitDec.action === 'partial_trim') {
          await exec.submitSellExit(state, pos, snap, exitDec.trimFraction, false, exitDec.reason, nowMs);
        }
      }

      // 2. Evaluate new alpha entries
      const activePosCount = livePosMap.size + Object.values(state.pendingOrders).filter((o) => o.side === 'buy').length;
      const currentGrossNotional = [...livePosMap.values()].reduce((acc, p) => {
        const px = snapshots.get(p.symbol)?.krakenMid ?? Number(p.mark_price ?? 0);
        return acc + Number(p.qty) * px;
      }, 0);

      if (!splitCtx.newEntriesBlocked && activePosCount < params.maxConcurrentPositions) {
        const candidates = evaluateEntrySignals(snapshots, (sym) => feed.getCandles15m(sym), macro, params);
        let slotsLeft = params.maxConcurrentPositions - activePosCount;
        let runningGross = currentGrossNotional;
        let runningCash = cash;

        for (const sig of candidates) {
          if (slotsLeft <= 0) break;
          if (livePosMap.has(sig.symbol)) continue;
          if ((state.cooldowns[sig.symbol] ?? 0) > nowMs) continue;

          const snap = snapshots.get(sig.symbol);
          if (!snap) continue;

          const notional = computePositionNotional(
            sig.symbol,
            equity,
            runningCash,
            runningGross,
            snap,
            splitCtx,
            macro.macroMomentumAllowed,
            params,
          );
          if (notional < params.minOrderNotionalUsd) continue;

          const placed = await exec.submitBuyEntry(
            state,
            sig.symbol,
            notional,
            snap,
            sig.regime === 'none' ? 'trend' : sig.regime,
            sig.stopPct,
            sig.targetPct,
            sig.trailAtrMult,
            sig.reason,
            nowMs,
          );
          if (placed) {
            slotsLeft -= 1;
            runningGross += notional;
            runningCash -= notional;
          }
        }
      }

      // 3. Zero-drag activity compliance fill check (guarantees >= 10 window fills & >= 80% tagged share)
      const hasOpenActivity = Object.values(state.positions).some((m) => m.regime === 'activity');
      if (
        !dryRun &&
        needsActivityComplianceFill(
          windowFills,
          taggedOrders,
          ordersAccepted,
          nowMs,
          splitCtx,
          hasOpenActivity,
          params,
        )
      ) {
        const btcSnap = snapshots.get('BTC-USD');
        if (
          btcSnap &&
          !btcSnap.stale &&
          !livePosMap.has('BTC-USD') &&
          btcSnap.ofi60s >= -0.10 &&
          cash >= params.activityMicroNotionalUsd * 2
        ) {
          await exec.submitBuyEntry(
            state,
            'BTC-USD',
            params.activityMicroNotionalUsd,
            btcSnap,
            'activity',
            0.004,
            0.002,
            1.2,
            `activity_compliance fills=${windowFills} tagged=${taggedOrders}/${ordersAccepted}`,
            nowMs,
          );
        }
      }

      // Periodic status heartbeat (every 60s)
      if (nowMs - lastHeartbeatMs >= 60_000 || runOnce) {
        lastHeartbeatMs = nowMs;
        const splitRets = Object.values(state.splits).map((sp) =>
          sp.openEquity > 0 ? (sp.currentEquity - sp.openEquity) / sp.openEquity : 0,
        );
        const estMppm = computeAnnualizedMppm(splitRets);
        const btcSnap = snapshots.get('BTC-USD');
        log.info(
          `HEARTBEAT split=${splitCtx.splitDay} eq=$${equity.toFixed(2)} cash=$${cash.toFixed(2)} splitRet=${(splitCtx.splitReturn * 100).toFixed(2)}% estMPPM=${estMppm.toFixed(2)} pos=${livePosMap.size} pending=${Object.keys(state.pendingOrders).length} fills=${windowFills} tagged=${taggedOrders}/${ordersAccepted} macroOk=${macro.macroMomentumAllowed} breadth4h=${(macro.breadth4h * 100).toFixed(0)}% btc=${btcSnap?.krakenMid.toFixed(1) ?? 'n/a'} ofi60s=${btcSnap?.ofi60s.toFixed(2) ?? '0'}`,
        );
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
