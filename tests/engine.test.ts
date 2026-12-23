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
    tsMs: Date.parse('2026-12-23T01:00:00Z'),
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
    ret4h: 0.02,
    ret12h: 0.03,
    fromHigh24hPct: -0.01,
    fromLow24hPct: 0.08,
    emaFast5m: 99.8,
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
    'agt_xukgougoysr2epnwdpzfqgas6u',
  );
  assert.match(nonce, /^mf1:[a-z2-7]{40}$/);
  assert.equal(nonce.length, 44);
});

test('15-coin deep universe formatting respects Kraken increments', () => {
  assert.equal(UNIVERSE.length, 15);
  const btc = UNIVERSE_BY_SYMBOL.get('BTC-USD')!;
  const zec = UNIVERSE_BY_SYMBOL.get('ZEC-USD')!;
  assert.equal(formatPrice(47456.78, btc), '47456.8');
  assert.equal(formatPrice(765.432, zec), '765.43');
  assert.equal(formatQty(0.00051234, btc), '0.00051234');
});

test('strict live-momentum gate stays 100% cash during market-wide 1h bleed despite stale 4h gains', () => {
  const now = Date.parse('2026-12-23T01:00:00Z');
  const bleedSnaps = new Map<string, MicrostructureSnapshot>([
    ['BTC-USD', mockSnap('BTC-USD', { ret1h: -0.012, ret15m: -0.004, ret4h: 0.06, ofi60s: -0.1 })],
    ['ZEC-USD', mockSnap('ZEC-USD', { ret1h: -0.030, ret15m: -0.008, ret4h: 0.25, ofi60s: -0.2 })],
    ['ALGO-USD', mockSnap('ALGO-USD', { ret1h: -0.008, ret15m: -0.002, ret4h: 0.08, ofi60s: -0.05 })],
  ]);

  const ranked = rankMomentumLeaders(bleedSnaps, {}, now, new Set());
  const plan = selectPortfolioPlan(ranked, new Set(), {}, bleedSnaps, now, true, DEFAULT_PARAMS);
  assert.equal(plan.allocations.length, 0);
});

test('strikes immediately into Top-2 live breakout leaders once 1h & 15m turn positive', () => {
  const now = Date.parse('2026-12-23T02:00:00Z');
  const bounceSnaps = new Map<string, MicrostructureSnapshot>([
    ['BTC-USD', mockSnap('BTC-USD', { ret1h: 0.008, ret15m: 0.004, ret5m: 0.002, ofi60s: 0.25 })],
    ['ZEC-USD', mockSnap('ZEC-USD', { ret1h: 0.045, ret15m: 0.015, ret5m: 0.006, atrPct15m: 0.018, ofi60s: 0.35 })],
    ['SOL-USD', mockSnap('SOL-USD', { ret1h: 0.024, ret15m: 0.009, ret5m: 0.003, atrPct15m: 0.012, ofi60s: 0.22 })],
  ]);

  const ranked = rankMomentumLeaders(bounceSnaps, {}, now, new Set());
  const plan = selectPortfolioPlan(ranked, new Set(), {}, bounceSnaps, now, true, DEFAULT_PARAMS);
  assert.equal(plan.allocations.length, 2);
  assert.equal(plan.allocations[0].symbol, 'ZEC-USD');
  assert.equal(plan.allocations[1].symbol, 'SOL-USD');
  const totalW = plan.allocations.reduce((a, b) => a + b.weight, 0);
  assert.ok(Math.abs(totalW - DEFAULT_PARAMS.grossTarget) < 1e-6);
});

test('fast -2.5% hard stop cuts losers and wide +2.8% trail rides big winners', () => {
  const ps: Record<string, PositionRiskState> = {
    'ZEC-USD': { symbol: 'ZEC-USD', entryPrice: 760, peakPrice: 836, enteredAtMs: 0 },
  };
  // +10% peak ($836), pulls back 2.0% ($819.3) -> trail is 2.5%, must hold
  const snapsHold = new Map([['ZEC-USD', mockSnap('ZEC-USD', { krakenMid: 819.5 })]]);
  assert.equal(evaluatePositionStops(ps, new Set(['ZEC-USD']), snapsHold, 6 * 3_600_000, DEFAULT_PARAMS).length, 0);

  // Pulls back 2.7% ($813.4) -> exits locking ~+7%
  const snapsTrail = new Map([['ZEC-USD', mockSnap('ZEC-USD', { krakenMid: 813 })]]);
  const exits = evaluatePositionStops(ps, new Set(['ZEC-USD']), snapsTrail, 6 * 3_600_000, DEFAULT_PARAMS);
  assert.equal(exits.length, 1);
  assert.equal(exits[0].isStopOut, false);

  // Hard stop at -2.6%
  const psLoss: Record<string, PositionRiskState> = {
    'SOL-USD': { symbol: 'SOL-USD', entryPrice: 60, peakPrice: 60.2, enteredAtMs: 0 },
  };
  const snapsStop = new Map([
    ['SOL-USD', mockSnap('SOL-USD', { krakenMid: 58.4 })],
    ['BTC-USD', mockSnap('BTC-USD', { ret1m: -0.005, ret5m: -0.009 })],
  ]);
  assert.equal(evaluatePositionStops(psLoss, new Set(['SOL-USD']), snapsStop, 6 * 3_600_000, DEFAULT_PARAMS)[0].isStopOut, true);
  assert.equal(isMarketFlashCrash(snapsStop).flushing, true);
});

test('MPPM(gamma=10) math matches split-2 clean start advantage', () => {
  assert.ok(computeAnnualizedMppm([0, 0.06]) > 9.0);
  assert.ok(computeAnnualizedMppm([0, 0.10]) > 13.5);
});
