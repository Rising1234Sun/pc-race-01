import { RACE_END_MS, RACE_START_MS, SPLIT_BOUNDARY_MS, UNIVERSE_BY_SYMBOL } from './config.ts';
import type { StrategyParams } from './config.ts';
import type { MicrostructureSnapshot, RuntimeState, SplitTracker } from './types.ts';

export interface SplitContext {
  splitDay: '2026-12-22' | '2026-12-23';
  splitStartMs: number;
  splitEndMs: number;
  elapsedMs: number;
  remainingMs: number;
  splitReturn: number;
  splitPeakReturn: number;
  splitDrawdownFromPeak: number;
  ratchetTriggered: boolean;
  newEntriesBlocked: boolean;
  exposureScale: number;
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

export function updateSplitRiskContext(
  state: RuntimeState,
  equity: number,
  nowMs: number,
  params: StrategyParams,
): SplitContext {
  const { splitDay, splitStartMs, splitEndMs } = resolveSplitWindow(nowMs);
  let tracker: SplitTracker | undefined = state.splits[splitDay];
  if (!tracker) {
    tracker = {
      splitDay,
      openEquity: equity,
      peakEquity: equity,
      currentEquity: equity,
      ratchetFloorReturn: null,
      haltedUntilMs: 0,
      fillsInSplit: 0,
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
  const splitDrawdownFromPeak =
    tracker.peakEquity > 0 ? (equity - tracker.peakEquity) / tracker.peakEquity : 0;

  // Arm profit-lock ratchet once split gain clears threshold
  let ratchetTriggered = false;
  if (splitPeakReturn >= params.splitProfitLockStart) {
    const floor = Math.max(0.0055, splitPeakReturn - params.splitProfitGivebackCap);
    tracker.ratchetFloorReturn =
      tracker.ratchetFloorReturn === null ? floor : Math.max(tracker.ratchetFloorReturn, floor);
    if (splitReturn <= tracker.ratchetFloorReturn) {
      ratchetTriggered = true;
      tracker.haltedUntilMs = Math.max(tracker.haltedUntilMs, nowMs + 45 * 60_000);
    }
  }

  const elapsedMs = Math.max(0, nowMs - splitStartMs);
  const remainingMs = Math.max(0, splitEndMs - nowMs);
  const nearEndNoEntry = remainingMs <= params.splitNoNewEntryMinutesBeforeEnd * 60_000;
  const hardBrakeHit = splitReturn <= params.splitHardDrawdownBrake;
  const inHalt = nowMs < tracker.haltedUntilMs;

  let exposureScale = 1.0;
  if (splitReturn >= params.splitProfitLockStart) {
    exposureScale *= 0.48;
  } else if (splitReturn >= 0.0065) {
    exposureScale *= 0.72;
  }
  if (splitReturn <= params.splitSoftDrawdownBrake) {
    exposureScale *= 0.50;
  }

  return {
    splitDay,
    splitStartMs,
    splitEndMs,
    elapsedMs,
    remainingMs,
    splitReturn,
    splitPeakReturn,
    splitDrawdownFromPeak,
    ratchetTriggered,
    newEntriesBlocked: nearEndNoEntry || hardBrakeHit || inHalt || ratchetTriggered,
    exposureScale,
  };
}

/**
 * Volatility-targeted, Kraken-depth-aware order notional sizing.
 * Keeps individual position risk balanced under MPPM(gamma=10) and avoids volume_cap rejections.
 */
export function computePositionNotional(
  symbol: string,
  equity: number,
  availableCash: number,
  currentGrossNotional: number,
  snap: MicrostructureSnapshot,
  splitCtx: SplitContext,
  macroMomentumAllowed: boolean,
  params: StrategyParams,
): number {
  const spec = UNIVERSE_BY_SYMBOL.get(symbol);
  if (!spec || equity <= 0 || availableCash <= 0) return 0;

  const baseGrossCap = macroMomentumAllowed
    ? params.maxGrossExposureNormal
    : params.maxGrossExposureDefensive;
  const effectiveGrossCap = baseGrossCap * splitCtx.exposureScale;
  const remainingGrossBudget = Math.max(0, equity * effectiveGrossCap - currentGrossNotional);
  if (remainingGrossBudget < params.minOrderNotionalUsd) return 0;

  const atr = Math.max(0.004, snap.atrPct15m);
  const volTargetNotional = equity * (params.targetVolRiskPerPos / atr) * splitCtx.exposureScale;
  const perSymbolCap = equity * spec.weightCap * splitCtx.exposureScale;
  const cashCap = availableCash * 0.94;

  // Liquidity guard: keep entry sensible relative to visible Kraken top-5 ask depth
  const depthCap = Math.max(params.minOrderNotionalUsd * 2, snap.krakenAskNotional * 3.5);

  const notional = Math.min(
    volTargetNotional,
    perSymbolCap,
    remainingGrossBudget,
    cashCap,
    params.maxSingleOrderNotionalUsd,
    depthCap,
  );
  if (notional < params.minOrderNotionalUsd) return 0;
  return notional;
}

/**
 * Low-cost compliance scheduler guaranteeing window_fills >= 10 and tagged share >= 80%
 * without ever forcing large low-conviction alpha bets.
 */
export function needsActivityComplianceFill(
  windowFills: number,
  taggedOrders: number,
  ordersAccepted: number,
  nowMs: number,
  splitCtx: SplitContext,
  hasOpenActivityPos: boolean,
  params: StrategyParams,
): boolean {
  if (hasOpenActivityPos) return false;
  if (splitCtx.remainingMs <= 30 * 60_000) return false;

  // Check tagged share first (if we ever need more tagged orders to clear 80% comfortably)
  const taggedShare = ordersAccepted > 0 ? taggedOrders / ordersAccepted : 1;
  if (ordersAccepted >= 1 && taggedShare < 0.88 && windowFills < params.targetTotalWindowFills) {
    return true;
  }

  // Pace schedule over the 24-hour window (each round-trip = 2 fills)
  const totalElapsedHours = Math.max(0, (nowMs - RACE_START_MS) / 3_600_000);
  if (totalElapsedHours >= 2.0 && windowFills < 2) return true;
  if (totalElapsedHours >= 6.0 && windowFills < 4) return true;
  if (totalElapsedHours >= 10.0 && windowFills < 6) return true;
  if (totalElapsedHours >= 15.0 && windowFills < 10) return true;
  if (totalElapsedHours >= 19.0 && windowFills < 12) return true;
  if (totalElapsedHours >= 21.5 && windowFills < params.targetTotalWindowFills) return true;
  return false;
}
