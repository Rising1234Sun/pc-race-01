import { UNIVERSE, UNIVERSE_BY_SYMBOL } from './config.ts';
import type { StrategyParams } from './config.ts';
import type { MicrostructureSnapshot, SplitTracker, TargetAllocation } from './types.ts';

export interface EntryEvaluation {
  shouldEnter: boolean;
  isStagedDump: boolean;
  allocations: TargetAllocation[];
  reason: string;
}

export interface Leg2Evaluation {
  shouldDeployLeg2: boolean;
  reason: string;
}

export interface PortfolioExitEvaluation {
  shouldExit: boolean;
  urgent: boolean;
  lockAsBanked: boolean;
  lockAsStopped: boolean;
  reason: string;
}

/**
 * Selects the core BTC/ETH/SOL basket plus an optional 18% elite breakout leader
 * when a liquid leader clearly outperforms BTC on both 4h and 12h horizons with positive live flow.
 */
export function buildCampaignAllocations(
  snapshots: Map<string, MicrostructureSnapshot>,
  grossTarget: number,
  params: StrategyParams,
): TargetAllocation[] {
  const btcSnap = snapshots.get('BTC-USD');
  const btcRet4h = btcSnap?.ret4h ?? 0;

  let bestLeader: { symbol: string; score: number; reason: string } | null = null;
  if (params.eliteLeaderShare > 0) {
    for (const spec of UNIVERSE) {
      if (spec.tier !== 'leader') continue;
      const snap = snapshots.get(spec.symbol);
      if (!snap || snap.stale || snap.krakenMid <= 0) continue;
      if (snap.krakenSpreadBps > spec.maxSpreadBps) continue;

      const rs4h = snap.ret4h - btcRet4h;
      if (
        snap.ret4h >= params.leaderMin4hRet &&
        snap.ret12h >= params.leaderMin12hRet &&
        snap.ret12h <= params.leaderMax12hRet &&
        rs4h >= params.leaderMinRs4h &&
        snap.ofi60s >= params.leaderMinOfi60s &&
        snap.crossVenueLeadBps >= -4.0
      ) {
        const score = 1.2 * snap.ret4h + 0.8 * snap.ret12h + 0.025 * snap.ofi60s;
        if (!bestLeader || score > bestLeader.score) {
          bestLeader = {
            symbol: spec.symbol,
            score,
            reason: `elite_leader r4h=${(snap.ret4h * 100).toFixed(2)}% r12h=${(snap.ret12h * 100).toFixed(2)}% rs=${(rs4h * 100).toFixed(2)}% ofi=${snap.ofi60s.toFixed(2)}`,
          };
        }
      }
    }
  }

  const coreShare = bestLeader ? grossTarget * (1 - params.eliteLeaderShare) : grossTarget;
  const out: TargetAllocation[] = [
    { symbol: 'BTC-USD', weight: coreShare * params.coreWeights.btc, reason: 'core_btc' },
    { symbol: 'ETH-USD', weight: coreShare * params.coreWeights.eth, reason: 'core_eth' },
    { symbol: 'SOL-USD', weight: coreShare * params.coreWeights.sol, reason: 'core_sol' },
  ];
  if (bestLeader) {
    out.push({
      symbol: bestLeader.symbol,
      weight: grossTarget * params.eliteLeaderShare,
      reason: bestLeader.reason,
    });
  }
  return out.filter((a) => {
    const snap = snapshots.get(a.symbol);
    return Boolean(snap && !snap.stale && snap.krakenMid > 0 && UNIVERSE_BY_SYMBOL.has(a.symbol));
  });
}

/**
 * Evaluates prompt anti-waterfall campaign entry so the bot NEVER sits idle for hours
 * while still stepping aside during active red liquidation flushes.
 */
export function evaluateCampaignEntry(
  snapshots: Map<string, MicrostructureSnapshot>,
  splitElapsedMs: number,
  splitRemainingMs: number,
  params: StrategyParams,
): EntryEvaluation {
  const btc = snapshots.get('BTC-USD');
  if (!btc || btc.stale || btc.krakenMid <= 0) {
    return { shouldEnter: false, isStagedDump: false, allocations: [], reason: 'btc_feed_unready' };
  }
  if (splitRemainingMs <= params.splitNoNewEntryMinutesBeforeEnd * 60_000) {
    return { shouldEnter: false, isStagedDump: false, allocations: [], reason: 'near_split_end' };
  }

  const redFlush =
    btc.ret1m < params.redFlush1mThreshold ||
    (btc.ret1h < -0.010 && btc.ret5m < -0.001) ||
    btc.ofi60s < -0.45 ||
    btc.crossVenueLeadBps < -7.0;

  if (redFlush) {
    return {
      shouldEnter: false,
      isStagedDump: false,
      allocations: [],
      reason: `wait_flush_end ret1m=${(btc.ret1m * 100).toFixed(2)}% ofi60s=${btc.ofi60s.toFixed(2)}`,
    };
  }

  const elapsedMin = splitElapsedMs / 60_000;
  const flowPositive = btc.ofi60s >= 0.02 || btc.ret1m > 0.0001;
  const maxWaitElapsed = elapsedMin >= params.entryMaxWaitMinutes;

  if (!flowPositive && !maxWaitElapsed) {
    return {
      shouldEnter: false,
      isStagedDump: false,
      allocations: [],
      reason: `await_micro_turn el=${elapsedMin.toFixed(1)}m ofi60s=${btc.ofi60s.toFixed(2)}`,
    };
  }

  const isStagedDump =
    btc.ret4h <= params.acuteDump4hThreshold && btc.ret1h <= params.acuteDump1hThreshold;
  const gross = isStagedDump ? params.dumpLeg1GrossTarget : params.fullGrossTarget;
  const allocations = buildCampaignAllocations(snapshots, gross, params);

  return {
    shouldEnter: allocations.length > 0,
    isStagedDump,
    allocations,
    reason: isStagedDump
      ? `staged_dump_leg1 gross=${(gross * 100).toFixed(0)}% btc_r4h=${(btc.ret4h * 100).toFixed(2)}%`
      : `full_deploy gross=${(gross * 100).toFixed(0)}% ofi60s=${btc.ofi60s.toFixed(2)} lead=${btc.crossVenueLeadBps.toFixed(1)}bp`,
  };
}

/**
 * Evaluates Leg 2 deployment after a staged-dump Leg 1 entry (either on deeper flush bounce or breakout confirm).
 */
export function evaluateLeg2Deployment(
  tracker: SplitTracker,
  snapshots: Map<string, MicrostructureSnapshot>,
  splitRemainingMs: number,
  params: StrategyParams,
): Leg2Evaluation {
  const btc = snapshots.get('BTC-USD');
  if (!btc || btc.stale || tracker.leg1BtcPrice <= 0) {
    return { shouldDeployLeg2: false, reason: 'unready' };
  }
  if (splitRemainingMs <= params.splitNoNewEntryMinutesBeforeEnd * 60_000) {
    return { shouldDeployLeg2: false, reason: 'near_split_end' };
  }
  const changeFromLeg1 = (btc.krakenMid - tracker.leg1BtcPrice) / tracker.leg1BtcPrice;
  if (changeFromLeg1 <= params.leg2DipTrigger && btc.ret1m > 0.0002 && btc.ofi60s >= 0.0) {
    return {
      shouldDeployLeg2: true,
      reason: `leg2_dip_bounce chg=${(changeFromLeg1 * 100).toFixed(2)}% ofi=${btc.ofi60s.toFixed(2)}`,
    };
  }
  if (changeFromLeg1 >= params.leg2BreakoutTrigger && btc.ofi60s >= 0.05) {
    return {
      shouldDeployLeg2: true,
      reason: `leg2_breakout_confirm chg=${(changeFromLeg1 * 100).toFixed(2)}% ofi=${btc.ofi60s.toFixed(2)}`,
    };
  }
  return { shouldDeployLeg2: false, reason: 'holding_leg1' };
}

/**
 * Evaluates portfolio-level Instant Floor-Lock, Uncapped Runner trailing stop,
 * real-time Binance dump front-running, catastrophe floor, and split-end flatten.
 */
export function evaluatePortfolioExit(
  tracker: SplitTracker,
  splitReturn: number,
  splitPeakReturn: number,
  splitRemainingMs: number,
  snapshots: Map<string, MicrostructureSnapshot>,
  effectiveArmReturn: number,
  effectiveFloorReturn: number,
  params: StrategyParams,
): PortfolioExitEvaluation {
  // 1. Mandatory clean split-end flatten
  if (splitRemainingMs <= params.splitFlattenMinutesBeforeEnd * 60_000) {
    return {
      shouldExit: true,
      urgent: splitRemainingMs <= 8 * 60_000,
      lockAsBanked: splitReturn > 0,
      lockAsStopped: splitReturn <= 0,
      reason: `split_end_flatten ret=${(splitReturn * 100).toFixed(2)}%`,
    };
  }

  // 2. Extreme windfall bank
  if (splitReturn >= params.hardCapReturn) {
    return {
      shouldExit: true,
      urgent: true,
      lockAsBanked: true,
      lockAsStopped: false,
      reason: `windfall_bank ret=${(splitReturn * 100).toFixed(2)}%`,
    };
  }

  // 3. Instant Floor-Lock & Uncapped Dynamic Runner
  if (tracker.profitFloorArmed || splitPeakReturn >= effectiveArmReturn) {
    const trailWidth =
      splitPeakReturn >= params.trailHighPeakThreshold
        ? params.trailHighWidth
        : params.trailLowWidth;
    const dynamicFloor = Math.max(
      effectiveFloorReturn,
      tracker.lockedFloorReturn ?? effectiveFloorReturn,
      splitPeakReturn - trailWidth,
    );

    if (splitReturn <= dynamicFloor) {
      return {
        shouldExit: true,
        urgent: true,
        lockAsBanked: true,
        lockAsStopped: false,
        reason: `floor_runner_bank ret=${(splitReturn * 100).toFixed(2)}% peak=${(splitPeakReturn * 100).toFixed(2)}% floor=${(dynamicFloor * 100).toFixed(2)}%`,
      };
    }

    // Real-time Binance Futures sudden dump front-runner while solidly in profit
    const btc = snapshots.get('BTC-USD');
    if (
      btc &&
      !btc.stale &&
      splitReturn >= params.dumpFrontRunMinRet &&
      btc.ofi60s <= params.dumpFrontRunOfi60s &&
      btc.crossVenueLeadBps <= params.dumpFrontRunLeadBps
    ) {
      return {
        shouldExit: true,
        urgent: true,
        lockAsBanked: true,
        lockAsStopped: false,
        reason: `cross_venue_dump_bank ret=${(splitReturn * 100).toFixed(2)}% ofi=${btc.ofi60s.toFixed(2)} lead=${btc.crossVenueLeadBps.toFixed(1)}bp`,
      };
    }
  }

  // 4. Hard catastrophe stop protecting MPPM(gamma=10) from left-tail crash
  if (splitReturn <= params.catastropheStopReturn) {
    return {
      shouldExit: true,
      urgent: true,
      lockAsBanked: false,
      lockAsStopped: true,
      reason: `catastrophe_stop ret=${(splitReturn * 100).toFixed(2)}%`,
    };
  }

  return {
    shouldExit: false,
    urgent: false,
    lockAsBanked: false,
    lockAsStopped: false,
    reason: 'hold',
  };
}
