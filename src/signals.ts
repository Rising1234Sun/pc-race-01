import { UNIVERSE, UNIVERSE_BY_SYMBOL } from './config.ts';
import type { StrategyParams } from './config.ts';
import type {
  MicrostructureSnapshot,
  PositionRiskState,
  TargetAllocation,
} from './types.ts';

export interface RankedCandidate {
  symbol: string;
  score: number;
  ret5m: number;
  ret15m: number;
  ret1h: number;
  ret4h: number;
  atrPct15m: number;
  fromHigh24hPct: number;
  ofi60s: number;
  aboveEma5m: boolean;
  reason: string;
}

export interface PositionExitSignal {
  symbol: string;
  urgent: boolean;
  isStopOut: boolean;
  reason: string;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function isMarketFlashCrash(snapshots: Map<string, MicrostructureSnapshot>): {
  flushing: boolean;
  reason: string;
} {
  const btc = snapshots.get('BTC-USD');
  if (!btc || btc.stale) return { flushing: false, reason: 'ok' };
  if (
    btc.ret1m < -0.004 ||
    btc.ret5m < -0.008 ||
    (btc.ret15m < -0.012 && btc.ret5m < -0.002)
  ) {
    return {
      flushing: true,
      reason: `btc_flash_flush r1m=${(btc.ret1m * 100).toFixed(2)}% r5m=${(btc.ret5m * 100).toFixed(2)}%`,
    };
  }
  return { flushing: false, reason: 'ok' };
}

/**
 * Ranks all 27 tradeable Kraken crypto coins by explosive Split-2 momentum
 * (1h + 15m + 4h) × volatility elasticity × live order-flow.
 */
export function rankMomentumLeaders(
  snapshots: Map<string, MicrostructureSnapshot>,
  cooldownUntilMs: Record<string, number>,
  nowMs: number,
  heldSymbols: Set<string>,
): RankedCandidate[] {
  const ranked: RankedCandidate[] = [];

  for (const spec of UNIVERSE) {
    const snap = snapshots.get(spec.symbol);
    if (!snap || snap.stale || snap.krakenMid <= 0) continue;
    if (snap.krakenSpreadBps > spec.maxSpreadBps && !heldSymbols.has(spec.symbol)) continue;

    const cdUntil = cooldownUntilMs[spec.symbol] ?? 0;
    if (!heldSymbols.has(spec.symbol) && nowMs < cdUntil) continue;

    const rawMom = 2.8 * snap.ret1h + 1.6 * snap.ret15m + 0.85 * snap.ret4h;
    const volBoost = clamp(snap.atrPct15m / 0.006, 0.75, 2.5);
    const flowBoost =
      1 +
      0.15 * clamp(snap.ofi60s, -1, 1) +
      0.08 * clamp(snap.krakenDepthImbalance, -1, 1);
    const aboveEma5m = snap.krakenMid >= snap.emaFast5m * 0.9975;
    const trendMult = aboveEma5m ? 1.12 : 0.75;

    const score = rawMom * volBoost * flowBoost * trendMult;

    ranked.push({
      symbol: spec.symbol,
      score,
      ret5m: snap.ret5m,
      ret15m: snap.ret15m,
      ret1h: snap.ret1h,
      ret4h: snap.ret4h,
      atrPct15m: snap.atrPct15m,
      fromHigh24hPct: snap.fromHigh24hPct,
      ofi60s: snap.ofi60s,
      aboveEma5m,
      reason: `sc=${score.toFixed(4)} r1h=${(snap.ret1h * 100).toFixed(2)}% r4h=${(snap.ret4h * 100).toFixed(2)}% r15m=${(snap.ret15m * 100).toFixed(2)}%`,
    });
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

export function evaluatePositionStops(
  positionStates: Record<string, PositionRiskState>,
  heldSymbols: Set<string>,
  snapshots: Map<string, MicrostructureSnapshot>,
  raceRemainingMs: number,
  params: StrategyParams,
): PositionExitSignal[] {
  const exits: PositionExitSignal[] = [];
  const inEndgame = raceRemainingMs <= params.endgameTightenMinutes * 60_000;

  for (const sym of heldSymbols) {
    const ps = positionStates[sym];
    const snap = snapshots.get(sym);
    if (!ps || !snap || snap.krakenMid <= 0 || ps.entryPrice <= 0) continue;

    const gain = (snap.krakenMid - ps.entryPrice) / ps.entryPrice;
    const peakGain = (Math.max(ps.peakPrice, snap.krakenMid) - ps.entryPrice) / ps.entryPrice;
    const drawdownFromPeak =
      ps.peakPrice > 0 ? (snap.krakenMid - ps.peakPrice) / ps.peakPrice : 0;

    if (gain <= params.positionHardStopPct) {
      exits.push({
        symbol: sym,
        urgent: true,
        isStopOut: true,
        reason: `hard_stop gain=${(gain * 100).toFixed(2)}%`,
      });
      continue;
    }

    if (inEndgame && peakGain >= 0.022 && drawdownFromPeak <= -params.trailWidthEndgame) {
      exits.push({
        symbol: sym,
        urgent: true,
        isStopOut: false,
        reason: `endgame_trail gain=${(gain * 100).toFixed(2)}% peak=${(peakGain * 100).toFixed(2)}%`,
      });
      continue;
    }

    if (peakGain >= params.trailArmPct) {
      let trailW = params.trailWidthBase;
      if (peakGain >= params.trailMonsterGainThreshold) {
        trailW = params.trailWidthMonster;
      } else if (peakGain >= params.trailHighGainThreshold) {
        trailW = params.trailWidthHigh;
      }
      if (drawdownFromPeak <= -trailW) {
        exits.push({
          symbol: sym,
          urgent: true,
          isStopOut: false,
          reason: `wide_trail gain=${(gain * 100).toFixed(2)}% peak=${(peakGain * 100).toFixed(2)}% dd=${(drawdownFromPeak * 100).toFixed(2)}%`,
        });
      }
    }
  }

  return exits;
}

/**
 * Concentrates 98% across the Top-3 live explosive movers with agile 15m rotation.
 */
export function selectPortfolioPlan(
  ranked: RankedCandidate[],
  heldSymbols: Set<string>,
  positionStates: Record<string, PositionRiskState>,
  snapshots: Map<string, MicrostructureSnapshot>,
  nowMs: number,
  allowNewEntries: boolean,
  params: StrategyParams,
): { allocations: TargetAllocation[]; rotateOut: PositionExitSignal[] } {
  const rankBySym = new Map(ranked.map((r) => [r.symbol, r]));

  const qualified = ranked.filter(
    (c) =>
      c.score > 0.015 &&
      c.ret1h >= params.minEntryRet1h &&
      c.ret15m >= params.minEntryRet15m &&
      c.ret5m >= params.minEntryRet5m &&
      c.aboveEma5m,
  );

  const kept: string[] = [];
  const rotateOut: PositionExitSignal[] = [];

  for (const sym of heldSymbols) {
    const ps = positionStates[sym];
    const snap = snapshots.get(sym);
    const curRank = rankBySym.get(sym);
    const heldMs = ps ? nowMs - ps.enteredAtMs : 0;
    const gain = ps && snap && ps.entryPrice > 0 ? (snap.krakenMid - ps.entryPrice) / ps.entryPrice : 0;

    if (heldMs < params.minHoldBeforeRotateMs || !allowNewEntries) {
      kept.push(sym);
      continue;
    }

    const bestChallenger = qualified.find((c) => !heldSymbols.has(c.symbol));
    if (bestChallenger && curRank) {
      const clearlyDominated =
        bestChallenger.score > Math.max(0.03, curRank.score * params.rotateScoreRatio) &&
        bestChallenger.ret1h >= curRank.ret1h + params.rotateMinRet1hEdge &&
        bestChallenger.ret15m >= 0.003;
      const stalledHolding =
        heldMs >= 20 * 60_000 &&
        curRank.ret1h < 0.002 &&
        gain < 0.006 &&
        bestChallenger.ret1h >= 0.015;

      if (clearlyDominated || stalledHolding) {
        rotateOut.push({
          symbol: sym,
          urgent: false,
          isStopOut: false,
          reason: `rotate_to_${bestChallenger.symbol} held1h=${(curRank.ret1h * 100).toFixed(1)}% new1h=${(bestChallenger.ret1h * 100).toFixed(1)}%`,
        });
        continue;
      }
    }
    kept.push(sym);
  }

  const chosen: RankedCandidate[] = [];
  for (const sym of kept) {
    const r = rankBySym.get(sym);
    if (r) chosen.push(r);
  }
  if (allowNewEntries) {
    for (const c of qualified) {
      if (chosen.length >= params.maxHoldings) break;
      if (chosen.some((x) => x.symbol === c.symbol)) continue;
      chosen.push(c);
    }
  }

  chosen.sort((a, b) => b.score - a.score);
  if (chosen.length === 0) {
    return { allocations: [], rotateOut };
  }

  const rawWeights: number[] = chosen.map((_, idx) => {
    if (chosen.length === 1) return Math.min(params.grossTarget, 0.50);
    if (chosen.length === 2) return idx === 0 ? 0.56 : 0.42;
    return params.slotWeights[idx] ?? 0.18;
  });

  const weights = rawWeights.map((w, i) => {
    const cap = UNIVERSE_BY_SYMBOL.get(chosen[i].symbol)?.maxWeight ?? 0.40;
    return Math.min(w, cap);
  });

  // Redistribute surplus cleanly so total reaches 98% across qualifying rockets
  let totalW = weights.reduce((a, b) => a + b, 0);
  if (chosen.length >= 2 && totalW < params.grossTarget - 1e-4) {
    let deficit = params.grossTarget - totalW;
    for (let i = 0; i < chosen.length && deficit > 1e-4; i++) {
      const cap = UNIVERSE_BY_SYMBOL.get(chosen[i].symbol)?.maxWeight ?? 0.40;
      const add = Math.min(Math.max(0, cap - weights[i]), deficit);
      weights[i] += add;
      deficit -= add;
    }
    if (deficit > 0.04 && allowNewEntries) {
      const extra = qualified.find((c) => !chosen.some((x) => x.symbol === c.symbol));
      if (extra) {
        const cap = UNIVERSE_BY_SYMBOL.get(extra.symbol)?.maxWeight ?? 0.30;
        chosen.push(extra);
        weights.push(Math.min(cap, deficit));
      }
    }
  }

  const allocations: TargetAllocation[] = chosen.map((c, i) => ({
    symbol: c.symbol,
    weight: weights[i],
    score: c.score,
    reason: c.reason,
  }));

  return { allocations, rotateOut };
}
