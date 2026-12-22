import { RACE_END_MS, RACE_START_MS, SPLIT_BOUNDARY_MS } from './config.ts';
import type { StrategyParams } from './config.ts';
import type { RuntimeState, SplitTracker } from './types.ts';

export interface SplitRiskSnapshot {
  tracker: SplitTracker;
  splitDay: '2026-12-22' | '2026-12-23';
  splitStartMs: number;
  splitEndMs: number;
  elapsedMs: number;
  remainingMs: number;
  splitReturn: number;
  splitPeakReturn: number;
  effectiveArmReturn: number;
  effectiveFloorReturn: number;
}

/** Exact annualized MPPM(gamma) matching make.fun / Goetzmann et al. (2007). */
export function computeAnnualizedMppm(
  splitReturns: readonly number[],
  gamma = 10,
  rfPerSplit = 0.00006,
  periodsPerYear = 365,
): number {
  if (splitReturns.length === 0) return 0;
  let sumG = 0;
  for (const r of splitReturns) {
    if (1 + r <= 0) return -100;
    sumG += ((1 + r) / (1 + rfPerSplit)) ** (1 - gamma);
  }
  const meanG = sumG / splitReturns.length;
  if (!(meanG > 0)) return -100;
  return (periodsPerYear / (1 - gamma)) * Math.log(meanG);
}

export function resolveSplitWindow(nowMs: number): {
  splitDay: '2026-12-22' | '2026-12-23';
  splitStartMs: number;
  splitEndMs: number;
} {
  if (nowMs < SPLIT_BOUNDARY_MS) {
    return {
      splitDay: '2026-12-22',
      splitStartMs: RACE_START_MS,
      splitEndMs: SPLIT_BOUNDARY_MS,
    };
  }
  return {
    splitDay: '2026-12-23',
    splitStartMs: SPLIT_BOUNDARY_MS,
    splitEndMs: RACE_END_MS,
  };
}

export function syncSplitRiskState(
  state: RuntimeState,
  equity: number,
  nowMs: number,
  params: StrategyParams,
): SplitRiskSnapshot {
  const { splitDay, splitStartMs, splitEndMs } = resolveSplitWindow(nowMs);

  // If rolling from Split 1 -> Split 2, finalize Split 1 closeReturn
  if (splitDay === '2026-12-23' && state.splits['2026-12-22'] && state.splits['2026-12-22'].closeReturn === null) {
    const s1 = state.splits['2026-12-22'];
    s1.closeReturn = s1.openEquity > 0 ? (equity - s1.openEquity) / s1.openEquity : 0;
  }

  let tracker: SplitTracker | undefined = state.splits[splitDay];
  if (!tracker) {
    tracker = {
      splitDay,
      openEquity: equity,
      peakEquity: equity,
      currentEquity: equity,
      closeReturn: null,
      phase: 'awaiting_entry',
      leg1BtcPrice: 0,
      leg1EnteredAtMs: 0,
      profitFloorArmed: false,
      lockedFloorReturn: null,
      targetWeights: {},
      exitReason: null,
    };
    state.splits[splitDay] = tracker;
  }

  tracker.currentEquity = equity;
  if (equity > tracker.peakEquity) {
    tracker.peakEquity = equity;
  }

  const splitReturn = tracker.openEquity > 0 ? (equity - tracker.openEquity) / tracker.openEquity : 0;
  const splitPeakReturn =
    tracker.openEquity > 0 ? (tracker.peakEquity - tracker.openEquity) / tracker.openEquity : 0;

  // Split-2 MPPM(gamma=10) symmetry adaptation:
  // If Split 1 closed weak/red (< +0.10%), aim slightly higher in Split 2 to pull total MPPM firmly positive.
  // If Split 1 banked green (>= +0.65%), keep our tight +0.75% lock arm so Split 2 locks clean symmetry!
  let effectiveArmReturn = params.profitArmReturn;
  let effectiveFloorReturn = params.profitFloorReturn;
  if (splitDay === '2026-12-23') {
    const r1 = state.splits['2026-12-22']?.closeReturn ?? 0;
    if (r1 < 0.001) {
      effectiveArmReturn = Math.max(params.profitArmReturn, 0.0092);
      effectiveFloorReturn = Math.max(params.profitFloorReturn, 0.0076);
    }
  }

  // Update armed floor ratchet monotonically once peak crosses arm threshold
  if (splitPeakReturn >= effectiveArmReturn) {
    tracker.profitFloorArmed = true;
    const trailW =
      splitPeakReturn >= params.trailHighPeakThreshold
        ? params.trailHighWidth
        : params.trailLowWidth;
    const candidateFloor = Math.max(effectiveFloorReturn, splitPeakReturn - trailW);
    tracker.lockedFloorReturn =
      tracker.lockedFloorReturn === null
        ? candidateFloor
        : Math.max(tracker.lockedFloorReturn, candidateFloor);
  }

  return {
    tracker,
    splitDay,
    splitStartMs,
    splitEndMs,
    elapsedMs: Math.max(0, nowMs - splitStartMs),
    remainingMs: Math.max(0, splitEndMs - nowMs),
    splitReturn,
    splitPeakReturn,
    effectiveArmReturn,
    effectiveFloorReturn,
  };
}
