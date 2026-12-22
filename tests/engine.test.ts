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
    tsMs: Date.parse('2026-12-22T22:30:00Z'),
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
    ret1h: 0.015,
    ret4h: 0.035,
    ret12h: 0.06,
    fromHigh24hPct: -0.01,
    fromLow24hPct: 0.12,
    emaFast5m: 100,
    emaMid5m: 99.5,
    emaSlow5m: 99,
    emaFast15m: 99.5,
    emaSlow15m: 99,
    atrPct5m: 0.004,
    atrPct15m: 0.010,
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
    'agt_rgmjx6v55ekuksiga7gfzr4jvy',
  );
  assert.match(nonce, /^mf1:[a-z2-7]{40}$/);
  assert.equal(nonce.length, 44);
});

test('25-coin universe formatting respects Kraken increments', () => {
  assert.equal(UNIVERSE.length, 25);
  const btc = UNIVERSE_BY_SYMBOL.get('BTC-USD')!;
  const zec = UNIVERSE_BY_SYMBOL.get('ZEC-USD')!;
  const strk = UNIVERSE_BY_SYMBOL.get('STRK-USD')!;
  assert.equal(formatPrice(49123.47, btc), '49123.5');
  assert.equal(formatPrice(832.126, zec), '832.13');
  assert.equal(formatPrice(0.055874, strk), '0.05587');
  assert.equal(formatQty(1234.56789, strk), '1234.56789');
});

test('MPPM(gamma=10) rewards symmetric dual-split gains over lopsided single-split', () => {
  const symmetric = computeAnnualizedMppm([0.06, 0.06]);
  const oneSplit = computeAnnualizedMppm([0.14, 0.0]);
  assert.ok(symmetric > oneSplit);
  assert.equal(computeAnnualizedMppm([0.05, -1.0]), -100);
});

test('leader ranker prioritizes high-volatility strong-momentum breakout leaders over low-vol majors', () => {
  const now = Date.parse('2026-12-22T22:30:00Z');
  const snaps = new Map<string, MicrostructureSnapshot>([
    ['BTC-USD', mockSnap('BTC-USD', { ret1h: 0.012, ret4h: 0.04, ret12h: 0.08, atrPct15m: 0.005 })],
    ['ETH-USD', mockSnap('ETH-USD', { ret1h: 0.010, ret4h: 0.03, ret12h: 0.06, atrPct15m: 0.005 })],
    ['ZEC-USD', mockSnap('ZEC-USD', { ret1h: 0.065, ret4h: 0.22, ret12h: 0.35, atrPct15m: 0.022, fromHigh24hPct: -0.01 })],
    ['NEAR-USD', mockSnap('NEAR-USD', { ret1h: 0.030, ret4h: 0.09, ret12h: 0.13, atrPct15m: 0.012, fromHigh24hPct: -0.005 })],
    ['ALGO-USD', mockSnap('ALGO-USD', { ret1h: 0.025, ret4h: 0.08, ret12h: 0.12, atrPct15m: 0.011, fromHigh24hPct: -0.01 })],
  ]);

  const ranked = rankMomentumLeaders(snaps, {}, now, new Set());
  assert.equal(ranked[0].symbol, 'ZEC-USD');
  assert.equal(ranked[1].symbol, 'NEAR-USD');
  assert.equal(ranked[2].symbol, 'ALGO-USD');

  const plan = selectPortfolioPlan(ranked, new Set(), {}, snaps, now, true, DEFAULT_PARAMS);
  assert.equal(plan.allocations.length, 3);
  assert.equal(plan.allocations[0].symbol, 'ZEC-USD');
  const totalW = plan.allocations.reduce((a, b) => a + b.weight, 0);
  assert.ok(Math.abs(totalW - DEFAULT_PARAMS.grossTarget) < 1e-6);
});

test('wide trailing stop ignores 1.5% pullbacks and rides +12% trend, exits on 3.3% drop from peak', () => {
  const ps: Record<string, PositionRiskState> = {
    'ZEC-USD': { symbol: 'ZEC-USD', entryPrice: 800, peakPrice: 820, enteredAtMs: 0 },
  };
  // At +2.5% peak, pulls back to +1.0% (1.5% drop): must NOT exit!
  const snapsHold1 = new Map([['ZEC-USD', mockSnap('ZEC-USD', { krakenMid: 808 })]]);
  assert.equal(evaluatePositionStops(ps, new Set(['ZEC-USD']), snapsHold1, 8 * 3_600_000, DEFAULT_PARAMS).length, 0);

  // At +14% peak ($912), pulls back 2.0% ($893.76): trail width is 3.2% so must STILL HOLD!
  ps['ZEC-USD'].peakPrice = 912;
  const snapsHold2 = new Map([['ZEC-USD', mockSnap('ZEC-USD', { krakenMid: 894 })]]);
  assert.equal(evaluatePositionStops(ps, new Set(['ZEC-USD']), snapsHold2, 8 * 3_600_000, DEFAULT_PARAMS).length, 0);

  // Pulls back 3.4% from $912 ($880.9): exits cleanly locking ~+10% gain!
  const snapsExit = new Map([['ZEC-USD', mockSnap('ZEC-USD', { krakenMid: 880.5 })]]);
  const exits = evaluatePositionStops(ps, new Set(['ZEC-USD']), snapsExit, 8 * 3_600_000, DEFAULT_PARAMS);
  assert.equal(exits.length, 1);
  assert.equal(exits[0].isStopOut, false);
});

test('hard stop exits at -3.6% and flash crash detector blocks new buys', () => {
  const ps: Record<string, PositionRiskState> = {
    'NEAR-USD': { symbol: 'NEAR-USD', entryPrice: 2.30, peakPrice: 2.32, enteredAtMs: 0 },
  };
  const snapsStop = new Map([
    ['NEAR-USD', mockSnap('NEAR-USD', { krakenMid: 2.215 })],
    ['BTC-USD', mockSnap('BTC-USD', { ret1m: -0.007, ret5m: -0.015 })],
  ]);
  const exits = evaluatePositionStops(ps, new Set(['NEAR-USD']), snapsStop, 6 * 3_600_000, DEFAULT_PARAMS);
  assert.equal(exits.length, 1);
  assert.equal(exits[0].isStopOut, true);
  assert.equal(isMarketFlashCrash(snapsStop).flushing, true);
});
