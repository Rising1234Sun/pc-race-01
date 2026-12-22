import { UNIVERSE_BY_SYMBOL } from './config.ts';
import type { StrategyParams } from './config.ts';
import { computeEma, computeHorizonReturn } from './market-feed.ts';
import type { Candle, MicrostructureSnapshot, PositionMeta, SignalDecision } from './types.ts';

export interface MacroRegimeState {
  btcRet4h: number;
  btcRet12h: number;
  btcAboveEma12h: boolean;
  breadth4h: number;
  breadth12h: number;
  macroMomentumAllowed: boolean;
  btcCrashBlocked: boolean;
}

export interface ExitDecision {
  action: 'hold' | 'partial_trim' | 'full_exit';
  urgent: boolean;
  trimFraction: number;
  reason: string;
}

export function computeMacroRegime(
  snapshots: Map<string, MicrostructureSnapshot>,
  candles15mLookup: (symbol: string) => readonly Candle[],
  params: StrategyParams,
): MacroRegimeState {
  const btcSnap = snapshots.get('BTC-USD');
  const btcCandles = candles15mLookup('BTC-USD');
  const btcPrice = btcSnap?.krakenMid ?? 0;
  const btcRet4h = computeHorizonReturn(btcCandles, btcPrice, 16);
  const btcRet12h = computeHorizonReturn(btcCandles, btcPrice, 48);
  const btcAboveEma12h = btcSnap ? btcSnap.krakenMid >= btcSnap.emaSlow15m * 0.9985 : false;

  let totalValid = 0;
  let aboveEma4h = 0;
  let aboveEma12h = 0;
  for (const snap of snapshots.values()) {
    if (snap.stale || snap.krakenMid <= 0) continue;
    totalValid += 1;
    if (snap.krakenMid > snap.emaFast15m) aboveEma4h += 1;
    if (snap.krakenMid > snap.emaSlow15m) aboveEma12h += 1;
  }

  const breadth4h = totalValid > 0 ? aboveEma4h / totalValid : 0;
  const breadth12h = totalValid > 0 ? aboveEma12h / totalValid : 0;
  const btcCrashBlocked =
    btcRet12h < params.btcCrash12hFloor || btcRet4h < params.btcCrash4hFloor;
  const macroMomentumAllowed =
    !btcCrashBlocked &&
    btcAboveEma12h &&
    breadth4h >= params.minBreadth4h &&
    breadth12h >= params.minBreadth12h;

  return {
    btcRet4h,
    btcRet12h,
    btcAboveEma12h,
    breadth4h,
    breadth12h,
    macroMomentumAllowed,
    btcCrashBlocked,
  };
}

function computeCandleOfi(candles: readonly Candle[], bars: number): number {
  if (candles.length === 0) return 0;
  const slice = candles.slice(-bars);
  let totalVol = 0;
  let buyVol = 0;
  for (const c of slice) {
    totalVol += c.volume;
    buyVol += c.takerBuyVolume;
  }
  return totalVol > 0 ? (2 * buyVol - totalVol) / totalVol : 0;
}

export function evaluateEntrySignals(
  snapshots: Map<string, MicrostructureSnapshot>,
  candles15mLookup: (symbol: string) => readonly Candle[],
  macro: MacroRegimeState,
  params: StrategyParams,
): SignalDecision[] {
  const decisions: SignalDecision[] = [];
  const btcCandles = candles15mLookup('BTC-USD');
  const btcMid = snapshots.get('BTC-USD')?.krakenMid ?? 0;
  const btcEma48 = computeEma(btcCandles.map((c) => c.close), 48, btcMid);
  const btcEma96 = computeEma(btcCandles.map((c) => c.close), 96, btcMid);

  for (const [symbol, snap] of snapshots.entries()) {
    const spec = UNIVERSE_BY_SYMBOL.get(symbol);
    if (!spec || snap.stale || snap.krakenMid <= 0) continue;
    if (snap.krakenSpreadBps > spec.maxSpreadBps) continue;

    const c15 = candles15mLookup(symbol);
    if (c15.length < 60) continue;

    const r15m = snap.ret15m;
    const r1h = snap.ret1h;
    const r4h = computeHorizonReturn(c15, snap.krakenMid, 16);
    const r12h = computeHorizonReturn(c15, snap.krakenMid, 48);
    const r24h = computeHorizonReturn(c15, snap.krakenMid, 96);
    const rs4h = r4h - macro.btcRet4h;
    const rs12h = r12h - macro.btcRet12h;
    const ofi15m4h = computeCandleOfi(c15, 16);
    const ofi15m1h = computeCandleOfi(c15, 4);
    const atr = Math.max(0.004, snap.atrPct15m);

    // Real-time microstructure veto: do not step in front of an active Binance Futures flush
    const liveFlushVeto =
      snap.ofi60s < -0.35 ||
      snap.crossVenueLeadBps < -8.0 ||
      snap.ret1m < -0.0045;
    if (liveFlushVeto) continue;

    // Regime 1: Macro-Gated Cross-Sectional Medium-Horizon Momentum Leader
    if (
      macro.macroMomentumAllowed &&
      snap.krakenMid > snap.emaFast15m &&
      snap.emaFast15m > snap.emaSlow15m &&
      r12h >= params.mom12hMin &&
      r4h >= params.mom4hMin &&
      r24h <= params.mom24hMax &&
      rs4h >= params.rs4hMin &&
      rs12h >= 0.0 &&
      r15m >= -0.011 &&
      r15m <= params.max15mChase &&
      ofi15m4h >= params.minOfi15mTrend &&
      snap.ofi60s >= params.minLiveOfi60s
    ) {
      const microBoost =
        0.015 * Math.max(-0.5, Math.min(1, snap.ofi60s)) +
        0.008 * Math.max(-0.5, Math.min(1, snap.krakenDepthImbalance)) +
        0.0008 * Math.max(-4, Math.min(8, snap.crossVenueLeadBps));
      const score =
        1.0 * r12h +
        1.25 * r4h +
        0.65 * rs12h +
        0.025 * ofi15m4h -
        0.55 * Math.max(0, r15m) +
        microBoost;

      const stopPct = Math.min(0.0185, Math.max(0.0090, params.stopAtrMult * atr));
      const targetPct = Math.min(0.052, Math.max(0.022, params.tpAtrMult * atr));
      decisions.push({
        symbol,
        regime: 'trend',
        score,
        confidence: Math.min(1, Math.max(0.35, score / 0.12)),
        stopPct,
        targetPct,
        trailAtrMult: params.trailAtrMult,
        reason: `trend r4h=${(r4h * 100).toFixed(2)}% r12h=${(r12h * 100).toFixed(2)}% rs4h=${(rs4h * 100).toFixed(2)}% ofi60s=${snap.ofi60s.toFixed(2)} lead=${snap.crossVenueLeadBps.toFixed(1)}bp`,
      });
      continue;
    }

    // Regime 2: Quality Core Oversold Dip-Bounce (BTC/ETH/SOL only, non-waterfall macro)
    const isCore = spec.tier === 'core';
    const btcStructurallyHealthy =
      macro.btcRet12h >= params.dipBtc12hFloor &&
      (btcEma96 <= 0 || btcEma48 >= btcEma96 * 0.986);

    if (isCore && btcStructurallyHealthy) {
      const deep4hDip = r4h <= params.dip4hThreshold && r15m > 0.0008 && ofi15m1h >= 0.03;
      const sharp1hFlushBounce = r1h <= params.dip1hThreshold && snap.ret1m > 0.0004 && snap.ofi60s >= 0.12;

      if ((deep4hDip || sharp1hFlushBounce) && snap.ofi60s >= 0.05 && snap.crossVenueLeadBps >= -3.0) {
        const score = 0.045 + Math.abs(Math.min(r1h, r4h * 0.55)) + 0.02 * snap.ofi60s;
        const stopPct = Math.min(0.015, Math.max(0.0080, 2.0 * atr));
        const targetPct = Math.min(0.025, Math.max(0.0120, 3.1 * atr));
        decisions.push({
          symbol,
          regime: 'snapback',
          score,
          confidence: Math.min(1, Math.max(0.35, score / 0.09)),
          stopPct,
          targetPct,
          trailAtrMult: 1.6,
          reason: `snapback r1h=${(r1h * 100).toFixed(2)}% r4h=${(r4h * 100).toFixed(2)}% ofi60s=${snap.ofi60s.toFixed(2)} lead=${snap.crossVenueLeadBps.toFixed(1)}bp`,
        });
      }
    }
  }

  decisions.sort((a, b) => b.score - a.score);
  return decisions;
}

export function evaluatePositionExit(
  meta: PositionMeta,
  snap: MicrostructureSnapshot,
  nowMs: number,
  splitRemainingMs: number,
  splitRatchetTriggered: boolean,
  alreadyTrimmed: boolean,
  params: StrategyParams,
): ExitDecision {
  const px = snap.krakenBid; // conservative mark-to-bid for exit triggers
  const ret = (px - meta.entryPrice) / meta.entryPrice;
  const peak = Math.max(meta.peakPrice, snap.krakenMid);
  const ddFromPeak = (px - peak) / peak;
  const heldMs = nowMs - meta.openedAtMs;
  const atr = Math.max(0.004, snap.atrPct15m);

  // 1. Mandatory pre-split-boundary flatten so both 12h splits lock clean positive closes
  if (splitRemainingMs <= params.splitFlattenMinutesBeforeEnd * 60_000) {
    return { action: 'full_exit', urgent: splitRemainingMs <= 10 * 60_000, trimFraction: 1, reason: 'split_boundary_flatten' };
  }

  // 2. Activity micro-position quick exit once held >= 3 min or small favorable move
  if (meta.regime === 'activity') {
    if (heldMs >= 3 * 60_000 || ret >= 0.0015 || ret <= -0.0030) {
      return { action: 'full_exit', urgent: false, trimFraction: 1, reason: 'activity_cycle_complete' };
    }
    return { action: 'hold', urgent: false, trimFraction: 0, reason: 'activity_hold' };
  }

  // 3. Split-level profit ratchet triggered
  if (splitRatchetTriggered) {
    return { action: 'full_exit', urgent: true, trimFraction: 1, reason: 'split_profit_ratchet' };
  }

  // 4. Hard stop or breakeven-protected stop
  const stopTriggerReturn = meta.breakevenArmed ? params.breakevenLockReturn : -meta.stopPct;
  if (ret <= stopTriggerReturn) {
    return {
      action: 'full_exit',
      urgent: true,
      trimFraction: 1,
      reason: meta.breakevenArmed ? `breakeven_stop ret=${(ret * 100).toFixed(2)}%` : `hard_stop ret=${(ret * 100).toFixed(2)}%`,
    };
  }

  // 5. Partial scale-out at +1.10% to bank realized PnL and arm breakeven lock
  if (!alreadyTrimmed && ret >= params.partialTpTrigger && heldMs >= params.minHoldTimeMs) {
    return {
      action: 'partial_trim',
      urgent: false,
      trimFraction: 0.5,
      reason: `partial_tp ret=${(ret * 100).toFixed(2)}%`,
    };
  }

  // 6. Full take-profit target
  if (ret >= meta.targetPct) {
    return { action: 'full_exit', urgent: false, trimFraction: 1, reason: `take_profit ret=${(ret * 100).toFixed(2)}%` };
  }

  // 7. Real-time cross-venue sudden flush protection when already in solid profit
  if (
    ret >= 0.0055 &&
    snap.ret1m <= -0.0035 &&
    snap.ofi60s <= -0.52 &&
    snap.crossVenueLeadBps <= -6.0
  ) {
    return {
      action: 'full_exit',
      urgent: true,
      trimFraction: 1,
      reason: `cross_venue_flush_protect ret=${(ret * 100).toFixed(2)}% ofi60s=${snap.ofi60s.toFixed(2)}`,
    };
  }

  // 8. Chandelier ATR trailing stop once profit >= trailArmTrigger
  const trailWidth = Math.max(params.minTrailPct, meta.trailAtrMult * atr);
  if (ret >= params.trailArmTrigger && ddFromPeak <= -trailWidth) {
    return {
      action: 'full_exit',
      urgent: true,
      trimFraction: 1,
      reason: `chandelier_trail ret=${(ret * 100).toFixed(2)}% ddPk=${(ddFromPeak * 100).toFixed(2)}%`,
    };
  }

  // 9. Max hold timeout
  const maxHoldMs = meta.regime === 'snapback' ? params.maxHoldDipMs : params.maxHoldMomMs;
  if (heldMs >= maxHoldMs) {
    return { action: 'full_exit', urgent: false, trimFraction: 1, reason: `max_hold_exit ret=${(ret * 100).toFixed(2)}%` };
  }

  return { action: 'hold', urgent: false, trimFraction: 0, reason: 'hold' };
}
