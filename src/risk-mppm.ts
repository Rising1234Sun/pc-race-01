import { RACE_END_MS, RACE_START_MS, SPLIT_BOUNDARY_MS } from './config.ts';
import type { RuntimeState, SplitTracker } from './types.ts';

export interface SplitRiskSnapshot {
  tracker: SplitTracker;
  splitDay: '2026-12-22' | '2026-12-23';
  splitStartMs: number;
  splitEndMs: number;
  elapsedMs: number;
  remainingMs: number;
  raceRemainingMs: number;
  splitReturn: number;
  totalReturn: number;
}

/** Exact annualized MPPM(gamma) matching make.fun / Goetzmann et al. (2007). */
export function computeAnnualizedMppm(
  splitReturns: readonly number[],
  gamma = 10,
  rfPerSplit = 0.00005,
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
): SplitRiskSnapshot {
  const { splitDay, splitStartMs, splitEndMs } = resolveSplitWindow(nowMs);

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
      phase: 'active',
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
  const totalReturn = state.startEquity > 0 ? (equity - state.startEquity) / state.startEquity : 0;

  return {
    tracker,
    splitDay,
    splitStartMs,
    splitEndMs,
    elapsedMs: Math.max(0, nowMs - splitStartMs),
    remainingMs: Math.max(0, splitEndMs - nowMs),
    raceRemainingMs: Math.max(0, RACE_END_MS - nowMs),
    splitReturn,
    totalReturn,
  };
}
