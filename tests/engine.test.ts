import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBindNonce, encodeBase32Lower } from '../src/bind.ts';
import { DEFAULT_PARAMS, formatPrice, formatQty, UNIVERSE_BY_SYMBOL } from '../src/config.ts';
import { computeAnnualizedMppm, syncSplitRiskState } from '../src/risk-mppm.ts';
import { buildCampaignAllocations, evaluateCampaignEntry, evaluatePortfolioExit } from '../src/signals.ts';
import { createInitialState } from '../src/state-store.ts';
import type { MicrostructureSnapshot } from '../src/types.ts';

function mockSnap(symbol: string, overrides: Partial<MicrostructureSnapshot> = {}): MicrostructureSnapshot {
  return {
    symbol,
    tsMs: Date.parse('2026-12-22T13:00:00Z'),
    krakenBid: 100,
    krakenAsk: 100.02,
    krakenMid: 100.01,
    krakenSpreadBps: 2.0,
    krakenBidNotional: 15_000,
    krakenAskNotional: 15_000,
    krakenDepthImbalance: 0.1,
    binanceMid: 100.02,
    binanceBidImbalance: 0.1,
    crossVenueLeadBps: 0.5,
    ofi15s: 0.15,
    ofi60s: 0.15,
    ofi300s: 0.1,
    recentFlowUsd60s: 200_000,
    ret1m: 0.0008,
    ret5m: 0.002,
    ret15m: 0.003,
    ret1h: 0.006,
    ret4h: 0.010,
    ret12h: 0.015,
    emaFast5m: 100,
    emaMid5m: 99.5,
    emaSlow5m: 99,
    emaFast15m: 99.5,
    emaSlow15m: 99,
    atrPct5m: 0.003,
    atrPct15m: 0.005,
    efficiencyRatio15m: 0.5,
    vwap4h: 99.5,
    vwapZScore: 0.5,
    rsi14_5m: 58,
    relStrengthVsBtc4h: 0,
    stale: false,
    ...overrides,
  };
}

test('deterministic bind nonce matches RFC 4648 lowercase base32 format', () => {
  assert.equal(encodeBase32Lower(new Uint8Array([0x66, 0x6f, 0x6f])), 'mzxw6');
  const nonce = buildBindNonce(
    'predicted-crypto-race-01',
    '01a23e0b-6d95-71ef-980d-1232a79f1df5',
    'agt_oowwebullungswpdfxomwwikae',
  );
  assert.match(nonce, /^mf1:[a-z2-7]{40}$/);
  assert.equal(nonce.length, 44);
});

test('price and qty formatting respect Kraken increments', () => {
  const btc = UNIVERSE_BY_SYMBOL.get('BTC-USD')!;
  const xrp = UNIVERSE_BY_SYMBOL.get('XRP-USD')!;
  assert.equal(formatPrice(45326.17, btc), '45326.2');
  assert.equal(formatQty(0.123456789, btc), '0.12345678');
  assert.equal(formatPrice(0.744524, xrp), '0.74452');
});

test('MPPM(gamma=10) rewards symmetric positive splits and penalizes lopsided loss', () => {
  const symmetric = computeAnnualizedMppm([0.015, 0.015]);
  const lopsided = computeAnnualizedMppm([0.05, -0.02]);
  assert.ok(symmetric > lopsided);
  assert.ok(symmetric > 5.0);
  assert.equal(computeAnnualizedMppm([0.05, -1.0]), -100);
});

test('campaign entry deploys promptly at 94% on healthy flow and pauses only during active flush', () => {
  const snaps = new Map<string, MicrostructureSnapshot>([
    ['BTC-USD', mockSnap('BTC-USD', { ret4h: 0.005, ret1h: 0.004, ret1m: 0.0005, ofi60s: 0.18 })],
    ['ETH-USD', mockSnap('ETH-USD')],
    ['SOL-USD', mockSnap('SOL-USD')],
    ['HYPE-USD', mockSnap('HYPE-USD', { ret4h: 0.032, ret12h: 0.035, ofi60s: 0.20 })],
  ]);

  const go = evaluateCampaignEntry(snaps, 5 * 60_000, 11 * 3_600_000, DEFAULT_PARAMS);
  assert.equal(go.shouldEnter, true);
  assert.equal(go.isStagedDump, false);
  const totalWeight = go.allocations.reduce((a, b) => a + b.weight, 0);
  assert.ok(Math.abs(totalWeight - DEFAULT_PARAMS.fullGrossTarget) < 1e-6);
  assert.ok(go.allocations.some((a) => a.symbol === 'HYPE-USD'));

  // Active red flush delays entry briefly
  snaps.set('BTC-USD', mockSnap('BTC-USD', { ret1m: -0.004, ofi60s: -0.60 }));
  const wait = evaluateCampaignEntry(snaps, 5 * 60_000, 11 * 3_600_000, DEFAULT_PARAMS);
  assert.equal(wait.shouldEnter, false);
});

test('instant floor-lock arms at +0.75%, rides uncapped runners, and banks on trail pullback', () => {
  const state = createInitialState('abcdef12');
  const t0 = Date.parse('2026-12-22T13:00:00Z');
  const snaps = new Map([['BTC-USD', mockSnap('BTC-USD')]]);

  syncSplitRiskState(state, 100_000, t0, DEFAULT_PARAMS);
  // Rally to +2.10%: arms floor well above +1.70% while still holding runner
  const rPeak = syncSplitRiskState(state, 102_100, t0 + 600_000, DEFAULT_PARAMS);
  assert.equal(rPeak.tracker.profitFloorArmed, true);
  assert.ok((rPeak.tracker.lockedFloorReturn ?? 0) >= 0.017);

  const holdEval = evaluatePortfolioExit(
    rPeak.tracker,
    rPeak.splitReturn,
    rPeak.splitPeakReturn,
    8 * 3_600_000,
    snaps,
    rPeak.effectiveArmReturn,
    rPeak.effectiveFloorReturn,
    DEFAULT_PARAMS,
  );
  assert.equal(holdEval.shouldExit, false);

  // Pull back from +2.10% to +1.72% triggers runner profit bank!
  const rPull = syncSplitRiskState(state, 101_720, t0 + 900_000, DEFAULT_PARAMS);
  const bankEval = evaluatePortfolioExit(
    rPull.tracker,
    rPull.splitReturn,
    rPull.splitPeakReturn,
    8 * 3_600_000,
    snaps,
    rPull.effectiveArmReturn,
    rPull.effectiveFloorReturn,
    DEFAULT_PARAMS,
  );
  assert.equal(bankEval.shouldExit, true);
  assert.equal(bankEval.lockAsBanked, true);
});

test('cross-venue sudden dump front-runner banks profit early when Binance flushes', () => {
  const state = createInitialState('abcdef12');
  const t0 = Date.parse('2026-12-22T13:00:00Z');
  syncSplitRiskState(state, 100_000, t0, DEFAULT_PARAMS);
  const rGain = syncSplitRiskState(state, 100_820, t0 + 600_000, DEFAULT_PARAMS);

  const dumpSnaps = new Map([
    ['BTC-USD', mockSnap('BTC-USD', { ofi60s: -0.68, crossVenueLeadBps: -7.5 })],
  ]);
  const exitDec = evaluatePortfolioExit(
    rGain.tracker,
    rGain.splitReturn,
    rGain.splitPeakReturn,
    6 * 3_600_000,
    dumpSnaps,
    rGain.effectiveArmReturn,
    rGain.effectiveFloorReturn,
    DEFAULT_PARAMS,
  );
  assert.equal(exitDec.shouldExit, true);
  assert.equal(exitDec.lockAsBanked, true);
  assert.match(exitDec.reason, /cross_venue_dump_bank/);
});

test('allocation falls back cleanly to 100% core when no leader qualifies', () => {
  const snaps = new Map([
    ['BTC-USD', mockSnap('BTC-USD', { ret4h: 0.01 })],
    ['ETH-USD', mockSnap('ETH-USD', { ret4h: 0.01 })],
    ['SOL-USD', mockSnap('SOL-USD', { ret4h: 0.01 })],
    ['ZEC-USD', mockSnap('ZEC-USD', { ret4h: -0.02, ret12h: -0.03 })],
  ]);
  const allocs = buildCampaignAllocations(snaps, 0.94, DEFAULT_PARAMS);
  assert.equal(allocs.length, 3);
  assert.ok(!allocs.some((a) => a.symbol === 'ZEC-USD'));
});
