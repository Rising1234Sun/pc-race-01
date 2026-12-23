import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBindNonce, encodeBase32Lower } from '../src/bind.ts';
import { DEFAULT_PARAMS, formatPrice, formatQty, UNIVERSE, UNIVERSE_BY_SYMBOL } from '../src/config.ts';
import { computeAnnualizedMppm } from '../src/risk-mppm.ts';
import {
  evaluatePositionStops,
  isMarketFlashCrash,
  rankMomentumLeaders,
  selectPortfolioPlan,
} from '../src/signals.ts';
import type { MicrostructureSnapshot, PositionRiskState } from '../src/types.ts';

function mockSnap(symbol: string, overrides: Partial<MicrostructureSnapshot> = {}): MicrostructureSnapshot {
  return {
    symbol,
    tsMs: Date.parse('2026-12-23T08:10:00Z'),
    krakenBid: 100,
    krakenAsk: 100.05,
    krakenMid: 100.025,
    krakenSpreadBps: 5.0,
    krakenBidNotional: 15_000,
    krakenAskNotional: 15_000,
    krakenDepthImbalance: 0.1,
    binanceMid: 100.03,
    binanceBidImbalance: 0.1,
    crossVenueLeadBps: 0.5,
    ofi15s: 0.15,
    ofi60s: 0.15,
    ofi300s: 0.1,
    recentFlowUsd60s: 200_000,
    ret1m: 0.001,
    ret5m: 0.003,
    ret15m: 0.006,
    ret1h: 0.025,
    ret4h: 0.04,
    ret12h: 0.03,
    fromHigh24hPct: -0.01,
    fromLow24hPct: 0.08,
    emaFast5m: 99.8,
    emaMid5m: 99.5,
    emaSlow5m: 99,
    emaFast15m: 99.5,
    emaSlow15m: 99,
    atrPct5m: 0.004,
    atrPct15m: 0.012,
    efficiencyRatio15m: 0.6,
    vwap4h: 98,
    vwapZScore: 1.0,
    rsi14_5m: 62,
    relStrengthVsBtc4h: 0.01,
    stale: false,
    ...overrides,
  };
}

test('deterministic bind nonce matches RFC 4648 lowercase base32 format', () => {
  assert.equal(encodeBase32Lower(new Uint8Array([0x66, 0x6f, 0x6f])), 'mzxw6');
  const nonce = buildBindNonce(
    'predicted-crypto-race-01',
    '01a23e0b-6d95-71ef-980d-1232a79f1df5',
    'agt_4qcstp67fufib37veetsywldpq',
  );
  assert.match(nonce, /^mf1:[a-z2-7]{40}$/);
  assert.equal(nonce.length, 44);
});

test('full 27-coin universe includes XMR, STRK, VVV, TAO and respects Kraken increments', () => {
  assert.equal(UNIVERSE.length, 27);
  const xmr = UNIVERSE_BY_SYMBOL.get('XMR-USD')!;
  const night = UNIVERSE_BY_SYMBOL.get('NIGHT-USD')!;
  assert.equal(formatPrice(367.984, xmr), '367.98');
  assert.equal(formatPrice(0.037974, night), '0.03797');
  assert.equal(formatQty(10.123456, xmr), '10.123456');
});

test('concentrates 98% into top 3 explosive movers (XMR/STRK/VVV) over sleepy majors', () => {
  const now = Date.parse('2026-12-23T08:10:00Z');
  const snaps = new Map<string, MicrostructureSnapshot>([
    ['BTC-USD', mockSnap('BTC-USD', { ret1h: 0.002, ret4h: 0.008, ret15m: 0.001, atrPct15m: 0.004 })],
    ['XMR-USD', mockSnap('XMR-USD', { ret1h: 0.042, ret4h: 0.050, ret15m: 0.015, atrPct15m: 0.014 })],
    ['STRK-USD', mockSnap('STRK-USD', { ret1h: 0.022, ret4h: 0.038, ret15m: 0.009, atrPct15m: 0.016 })],
    ['VVV-USD', mockSnap('VVV-USD', { ret1h: 0.018, ret4h: 0.035, ret15m: 0.007, atrPct15m: 0.013 })],
    ['TAO-USD', mockSnap('TAO-USD', { ret1h: 0.014, ret4h: 0.024, ret15m: 0.005, atrPct15m: 0.011 })],
  ]);

  const ranked = rankMomentumLeaders(snaps, {}, now, new Set());
  const plan = selectPortfolioPlan(ranked, new Set(), {}, snaps, now, true, DEFAULT_PARAMS);
  assert.equal(plan.allocations[0].symbol, 'XMR-USD');
  const totalW = plan.allocations.reduce((a, b) => a + b.weight, 0);
  assert.ok(Math.abs(totalW - DEFAULT_PARAMS.grossTarget) < 1e-6);
});

test('endgame stops cut losers at -2.8% and protect winners cleanly', () => {
  const ps: Record<string, PositionRiskState> = {
    'XMR-USD': { symbol: 'XMR-USD', entryPrice: 368, peakPrice: 404.8, enteredAtMs: 0 },
  };
  const snapsHold = new Map([['XMR-USD', mockSnap('XMR-USD', { krakenMid: 398 })]]);
  assert.equal(evaluatePositionStops(ps, new Set(['XMR-USD']), snapsHold, 2 * 3_600_000, DEFAULT_PARAMS).length, 0);

  const snapsTrail = new Map([['XMR-USD', mockSnap('XMR-USD', { krakenMid: 394 })]]);
  assert.equal(evaluatePositionStops(ps, new Set(['XMR-USD']), snapsTrail, 2 * 3_600_000, DEFAULT_PARAMS).length, 1);

  const psLoss: Record<string, PositionRiskState> = {
    'STRK-USD': { symbol: 'STRK-USD', entryPrice: 0.056, peakPrice: 0.056, enteredAtMs: 0 },
  };
  const snapsStop = new Map([
    ['STRK-USD', mockSnap('STRK-USD', { krakenMid: 0.0543 })],
    ['BTC-USD', mockSnap('BTC-USD', { ret1m: -0.005, ret5m: -0.009 })],
  ]);
  assert.equal(evaluatePositionStops(psLoss, new Set(['STRK-USD']), snapsStop, 2 * 3_600_000, DEFAULT_PARAMS)[0].isStopOut, true);
  assert.equal(isMarketFlashCrash(snapsStop).flushing, true);
});

test('MPPM(gamma=10) math verifies clean sprint podium targets', () => {
  assert.ok(computeAnnualizedMppm([0, 0.028]) > 4.6);
  assert.ok(computeAnnualizedMppm([0, 0.060]) > 9.2);
  assert.ok(computeAnnualizedMppm([0, 0.100]) > 13.7);
});
