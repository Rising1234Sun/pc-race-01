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
  ret15m: number;
  ret1h: number;
  ret4h: number;
  ret12h: number;
  atrPct15m: number;
  fromHigh24hPct: number;
  ofi60s: number;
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
    (btc.ret15m < -0.012 && btc.ret5m < -0.002) ||
    (btc.ret5m < -0.004 && btc.ofi60s < -0.30)
  ) {
    return {
      flushing: true,
      reason: `btc_flash_flush r1m=${(btc.ret1m * 100).toFixed(2)}% r5m=${(btc.ret5m * 100).toFixed(2)}% r15m=${(btc.ret15m * 100).toFixed(2)}%`,
    };
  }
  return { flushing: false, reason: 'ok' };
}

/**
 * Ranks all 25 liquid crypto coins by volatility-adjusted multi-horizon momentum,
 * order-flow imbalance, and proximity to 24h highs.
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

    const rawMom =
      1.75 * snap.ret1h +
      1.05 * snap.ret4h +
      0.45 * snap.ret12h +
      0.55 * snap.ret15m;
    const volBoost = clamp(snap.atrPct15m / 0.0065, 0.75, 2.5);
    const flowBoost =
      1 +
      0.14 * clamp(snap.ofi60s, -1, 1) +
      0.08 * clamp(snap.krakenDepthImbalance, -1, 1);
    const highProx =
      snap.fromHigh24hPct >= -0.035 ? 1.15 : snap.fromHigh24hPct >= -0.07 ? 1.0 : 0.85;
    const trendPenalty =
      snap.krakenMid < snap.emaSlow5m * 0.992 && snap.ret1h < 0 ? 0.7 : 1.0;

    const score = rawMom * volBoost * flowBoost * highProx * trendPenalty;

    ranked.push({
      symbol: spec.symbol,
      score,
      ret15m: snap.ret15m,
      ret1h: snap.ret1h,
      ret4h: snap.ret4h,
      ret12h: snap.ret12h,
      atrPct15m: snap.atrPct15m,
      fromHigh24hPct: snap.fromHigh24hPct,
      ofi60s: snap.ofi60s,
      reason: `sc=${score.toFixed(4)} r1h=${(snap.ret1h * 100).toFixed(2)}% r4h=${(snap.ret4h * 100).toFixed(2)}% atr=${(snap.atrPct15m * 100).toFixed(2)}% fHi=${(snap.fromHigh24hPct * 100).toFixed(1)}%`,
    });
  }

  ranked.sort((a, b) => b.score - a.score);
  return ranked;
}

/**
 * Evaluates per-position wide hard stop and uncapped dynamic trailing stop.
 * Never arms below +4.0% so trends are not shaken out on routine 1%-2% pullbacks.
 */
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

    // 1. Hard stop from entry
    if (gain <= params.positionHardStopPct) {
      exits.push({
        symbol: sym,
        urgent: true,
        isStopOut: true,
        reason: `hard_stop gain=${(gain * 100).toFixed(2)}%`,
      });
      continue;
    }

    // 2. Endgame lock (final 90m of race if solidly up >= +3.0%)
    if (inEndgame && peakGain >= 0.03 && drawdownFromPeak <= -params.trailWidthEndgame) {
      exits.push({
        symbol: sym,
        urgent: true,
        isStopOut: false,
        reason: `endgame_trail gain=${(gain * 100).toFixed(2)}% peak=${(peakGain * 100).toFixed(2)}%`,
      });
      continue;
    }

    // 3. Wide uncapped runner trailing stop (only arms >= +4.0%)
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
 * Selects concentrated Top-3 high-volatility leaders with anti-churn rotation discipline.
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
  const eligibleNew = ranked.filter((c) => {
    const sn = snapshots.get(c.symbol);
    const notDumpingNow = !sn || (sn.ret5m > -0.008 && sn.ret1m > -0.004);
    return (
      notDumpingNow &&
      c.score > 0.005 &&
      c.ret15m > -0.015 &&
      c.ret1h > -0.012 &&
      (c.ret4h > -0.005 || c.ret1h > 0.008)
    );
  });

  // Fallback if market is mild positive grind without big 4h winners
  const pool =
    eligibleNew.length > 0
      ? eligibleNew
      : ranked.filter((c) => {
          const sn = snapshots.get(c.symbol);
          const notDumpingNow = !sn || (sn.ret5m > -0.006 && sn.ret1m > -0.003);
          return notDumpingNow && c.score > 0.001 && c.ret15m > -0.008 && c.ret1h > -0.006;
        });

  const kept: string[] = [];
  const rotateOut: PositionExitSignal[] = [];

  for (const sym of heldSymbols) {
    const ps = positionStates[sym];
    const snap = snapshots.get(sym);
    const curRank = rankBySym.get(sym);
    const heldMs = ps ? nowMs - ps.enteredAtMs : 0;
    const gain = ps && snap && ps.entryPrice > 0 ? (snap.krakenMid - ps.entryPrice) / ps.entryPrice : 0;

    // Respect minimum hold time to prevent fee-bleed churning
    if (heldMs < params.minHoldBeforeRotateMs || !allowNewEntries) {
      kept.push(sym);
      continue;
    }

    const bestChallenger = pool.find((c) => !heldSymbols.has(c.symbol));
    if (bestChallenger && curRank) {
      const clearlyDominated =
        bestChallenger.score > Math.max(0.015, curRank.score * params.rotateScoreRatio) &&
        bestChallenger.ret1h >= curRank.ret1h + params.rotateMinRet1hEdge &&
        bestChallenger.ret15m > 0.004;
      const stalledHolding =
        heldMs >= 45 * 60_000 &&
        curRank.ret1h < -0.015 &&
        gain < 0.005 &&
        bestChallenger.ret1h >= 0.020;

      if (clearlyDominated || stalledHolding) {
        rotateOut.push({
          symbol: sym,
          urgent: false,
          isStopOut: false,
          reason: `rotate_to_${bestChallenger.symbol} heldSc=${curRank.score.toFixed(3)} newSc=${bestChallenger.score.toFixed(3)}`,
        });
        continue;
      }
    }
    kept.push(sym);
  }

  // Build selected basket up to maxHoldings (3)
  const chosen: RankedCandidate[] = [];
  for (const sym of kept) {
    const r = rankBySym.get(sym);
    if (r) chosen.push(r);
  }
  if (allowNewEntries) {
    for (const c of pool) {
      if (chosen.length >= params.maxHoldings) break;
      if (chosen.some((x) => x.symbol === c.symbol)) continue;
      chosen.push(c);
    }
  }

  chosen.sort((a, b) => b.score - a.score);
  if (chosen.length === 0) {
    return { allocations: [], rotateOut };
  }

  // Assign concentrated tournament weights (52% / 28% / 16%) respecting per-coin maxWeight caps
  const rawWeights: number[] = chosen.map((_, idx) => {
    if (chosen.length === 1) return params.grossTarget;
    if (chosen.length === 2) return idx === 0 ? params.grossTarget * 0.62 : params.grossTarget * 0.38;
    return params.slotWeights[idx] ?? 0.16;
  });

  // Cap by spec.maxWeight and redistribute surplus cleanly across other chosen coins
  const weights = rawWeights.map((w, i) => {
    const cap = UNIVERSE_BY_SYMBOL.get(chosen[i].symbol)?.maxWeight ?? 0.35;
    return Math.min(w, cap);
  });
  let totalW = weights.reduce((a, b) => a + b, 0);
  if (totalW < params.grossTarget - 1e-4) {
    let deficit = params.grossTarget - totalW;
    for (let i = 0; i < chosen.length && deficit > 1e-4; i++) {
      const cap = UNIVERSE_BY_SYMBOL.get(chosen[i].symbol)?.maxWeight ?? 0.35;
      const room = Math.max(0, cap - weights[i]);
      const add = Math.min(room, deficit);
      weights[i] += add;
      deficit -= add;
    }
    // If all 3 coins were capped below grossTarget, add a 4th liquid runner to utilize full capital
    if (deficit > 0.04 && allowNewEntries) {
      const fourth = pool.find((c) => !chosen.some((x) => x.symbol === c.symbol));
      if (fourth) {
        const cap = UNIVERSE_BY_SYMBOL.get(fourth.symbol)?.maxWeight ?? 0.25;
        chosen.push(fourth);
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
