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
  buildCampaignAllocations,
  evaluateCampaignEntry,
  evaluateLeg2Deployment,
  evaluatePortfolioExit,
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
    `Starting Meridian Digital engine | commit8=${commit8} | dryRun=${dryRun} | universe=${UNIVERSE_BY_SYMBOL.size} symbols | fullGross=${(params.fullGrossTarget * 100).toFixed(0)}% | arm=+${(params.profitArmReturn * 100).toFixed(2)}% | floor=+${(params.profitFloorReturn * 100).toFixed(2)}%`,
  );
  log.info('Warming up historical 5m & 15m candles across universe...');
  await feed.warmup();
  feed.start();

  await new Promise((r) => setTimeout(r, 3_500));
  log.info('3-WebSocket microstructure streams active. Entering live control loop.');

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

      const risk = syncSplitRiskState(state, equity, nowMs, params);
      const tr = risk.tracker;

      // State Machine for the current 12-hour split:
      if (tr.phase === 'awaiting_entry') {
        const entry = evaluateCampaignEntry(snapshots, risk.elapsedMs, risk.remainingMs, params);
        if (entry.shouldEnter) {
          const weights: Record<string, number> = {};
          for (const a of entry.allocations) weights[a.symbol] = a.weight;
          tr.targetWeights = weights;
          tr.phase = entry.isStagedDump ? 'leg1_active' : 'full_active';
          tr.leg1BtcPrice = snapshots.get('BTC-USD')?.krakenMid ?? 0;
          tr.leg1EnteredAtMs = nowMs;
          log.info(`CAMPAIGN START (${tr.splitDay}) phase=${tr.phase} | ${entry.reason} | alloc=${JSON.stringify(weights)}`);
          await exec.stepTowardTargetWeights(state, tr.targetWeights, equity, cash, livePosMap, snapshots, nowMs);
        } else if (runOnce) {
          log.info(`AWAITING ENTRY (${tr.splitDay}): ${entry.reason}`);
        }
      } else if (tr.phase === 'leg1_active' || tr.phase === 'full_active') {
        // First check portfolio exit triggers (Instant Floor-Lock + Uncapped Runner / Dump Front-Runner / Catastrophe / Split End)
        const exitEval = evaluatePortfolioExit(
          tr,
          risk.splitReturn,
          risk.splitPeakReturn,
          risk.remainingMs,
          snapshots,
          risk.effectiveArmReturn,
          risk.effectiveFloorReturn,
          params,
        );
        if (exitEval.shouldExit) {
          tr.phase = 'exiting';
          tr.exitReason = exitEval.reason;
          log.info(`EXIT TRIGGERED (${tr.splitDay}): ${exitEval.reason}`);
          const flat = await exec.stepFlattenAll(state, livePosMap, snapshots, exitEval.urgent, exitEval.reason, nowMs);
          if (flat) {
            tr.phase = exitEval.lockAsBanked ? 'banked_locked' : 'stopped_locked';
            tr.closeReturn = risk.splitReturn;
            log.info(`SPLIT LOCKED (${tr.splitDay}) phase=${tr.phase} finalSplitRet=${(risk.splitReturn * 100).toFixed(2)}%`);
          }
        } else {
          // If in leg1_active, check whether to scale up to full_active (94%)
          if (tr.phase === 'leg1_active') {
            const leg2 = evaluateLeg2Deployment(tr, snapshots, risk.remainingMs, params);
            if (leg2.shouldDeployLeg2) {
              const allocs = buildCampaignAllocations(snapshots, params.fullGrossTarget, params);
              const weights: Record<string, number> = {};
              for (const a of allocs) weights[a.symbol] = a.weight;
              tr.targetWeights = weights;
              tr.phase = 'full_active';
              log.info(`LEG 2 DEPLOY (${tr.splitDay}): ${leg2.reason} | alloc=${JSON.stringify(weights)}`);
            }
          }
          // Continue slicing into target weights until fully deployed
          await exec.stepTowardTargetWeights(state, tr.targetWeights, equity, cash, livePosMap, snapshots, nowMs);
        }
      } else if (tr.phase === 'exiting') {
        const flat = await exec.stepFlattenAll(
          state,
          livePosMap,
          snapshots,
          true,
          tr.exitReason ?? 'completing_exit',
          nowMs,
        );
        if (flat) {
          tr.phase = risk.splitReturn > 0.002 ? 'banked_locked' : 'stopped_locked';
          tr.closeReturn = risk.splitReturn;
          log.info(`SPLIT EXIT COMPLETE (${tr.splitDay}) phase=${tr.phase} splitRet=${(risk.splitReturn * 100).toFixed(2)}%`);
        }
      } else if (livePosMap.size > 0) {
        // Safety sweep: if locked in cash but stray residual position exists, flatten cleanly
        await exec.stepFlattenAll(state, livePosMap, snapshots, true, 'locked_residual_sweep', nowMs);
      }

      // Heartbeat every 30s (or on --once)
      if (nowMs - lastHeartbeatMs >= 30_000 || runOnce) {
        lastHeartbeatMs = nowMs;
        const splitRets = Object.values(state.splits).map((sp) =>
          sp.openEquity > 0 ? (sp.currentEquity - sp.openEquity) / sp.openEquity : 0,
        );
        const estMppm = computeAnnualizedMppm(splitRets);
        const btcSnap = snapshots.get('BTC-USD');
        const deployedUsd = [...livePosMap.values()].reduce((acc, p) => {
          const px = snapshots.get(p.symbol)?.krakenMid ?? Number(p.mark_price ?? 0);
          return acc + Number(p.qty) * px;
        }, 0);
        const deployedPct = equity > 0 ? (deployedUsd / equity) * 100 : 0;
        log.info(
          `HEARTBEAT split=${risk.splitDay} phase=${tr.phase} eq=$${equity.toFixed(2)} dep=${deployedPct.toFixed(1)}% sRet=${(risk.splitReturn * 100).toFixed(2)}% peak=${(risk.splitPeakReturn * 100).toFixed(2)}% floor=${tr.lockedFloorReturn !== null ? (tr.lockedFloorReturn * 100).toFixed(2) + '%' : 'unarmed'} estMPPM=${estMppm.toFixed(2)} fills=${windowFills} tagged=${taggedOrders}/${ordersAccepted} btc=${btcSnap?.krakenMid.toFixed(1) ?? 'n/a'} ofi60s=${btcSnap?.ofi60s.toFixed(2) ?? '0'} lead=${btcSnap?.crossVenueLeadBps.toFixed(1) ?? '0'}bp`,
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
