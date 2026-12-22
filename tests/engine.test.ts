import assert from 'node:assert/strict';
import test from 'node:test';
import { buildBindNonce, encodeBase32Lower } from '../src/bind.ts';
import { DEFAULT_PARAMS, formatPrice, formatQty, UNIVERSE_BY_SYMBOL } from '../src/config.ts';
import { computeAnnualizedMppm, computePositionNotional, needsActivityComplianceFill, updateSplitRiskContext } from '../src/risk-mppm.ts';
import { evaluatePositionExit } from '../src/signals.ts';
import { createInitialState } from '../src/state-store.ts';
import type { MicrostructureSnapshot, PositionMeta } from '../src/types.ts';

test('deterministic bind nonce matches RFC 4648 lowercase base32 format', () => {
  assert.equal(encodeBase32Lower(new Uint8Array([0x66, 0x6f, 0x6f])), 'mzxw6');
  const nonce = buildBindNonce(
    'predicted-crypto-race-01',
    '01a23e0b-6d95-71ef-980d-1232a79f1df5',
    'agt_oowwebullungswpdfxomwwikae',
  );
  assert.match(nonce, /^mf1:[a-z2-7]{40}$/);
  assert.equal(nonce.length, 44);
  assert.equal(
    nonce,
    buildBindNonce(
      'predicted-crypto-race-01',
      '01a23e0b-6d95-71ef-980d-1232a79f1df5',
      'agt_oowwebullungswpdfxomwwikae',
    ),
  );
});

test('price and qty formatting respect Kraken increments', () => {
  const btc = UNIVERSE_BY_SYMBOL.get('BTC-USD')!;
  const xrp = UNIVERSE_BY_SYMBOL.get('XRP-USD')!;
  assert.equal(formatPrice(45326.17, btc), '45326.2');
  assert.equal(formatQty(0.123456789, btc), '0.12345678');
  assert.equal(formatPrice(0.744524, xrp), '0.74452');
  assert.equal(formatQty(100.5, xrp), '100.5');
});

test('MPPM(gamma=10) heavily penalizes asymmetric negative split vs balanced splits', () => {
  const balanced = computeAnnualizedMppm([0.015, 0.015]);
  const lopsided = computeAnnualizedMppm([0.05, -0.02]);
  const ruin = computeAnnualizedMppm([0.05, -1.0]);
  assert.ok(balanced > lopsided, `expected balanced (${balanced}) > lopsided (${lopsided})`);
  assert.ok(balanced > 5.0);
  assert.equal(ruin, -100);
});

test('split profit ratchet arms and blocks entries when giveback cap breached', () => {
  const state = createInitialState('abcdef12');
  const t0 = Date.parse('2026-12-22T15:00:00Z');
  updateSplitRiskContext(state, 100_000, t0, DEFAULT_PARAMS);
  const peakCtx = updateSplitRiskContext(state, 101_600, t0 + 60_000, DEFAULT_PARAMS);
  assert.equal(peakCtx.ratchetTriggered, false);
  assert.ok(peakCtx.exposureScale < 0.6);

  const dropCtx = updateSplitRiskContext(state, 101_100, t0 + 120_000, DEFAULT_PARAMS);
  assert.equal(dropCtx.ratchetTriggered, true);
  assert.equal(dropCtx.newEntriesBlocked, true);
});

test('position sizing scales inversely with ATR and caps by depth and cash', () => {
  const state = createInitialState('abcdef12');
  const t0 = Date.parse('2026-12-22T15:00:00Z');
  const ctx = updateSplitRiskContext(state, 100_000, t0, DEFAULT_PARAMS);

  const makeSnap = (atrPct15m: number): MicrostructureSnapshot => ({
    symbol: 'BTC-USD',
    tsMs: t0,
    krakenBid: 45000,
    krakenAsk: 45000.1,
    krakenMid: 45000.05,
    krakenSpreadBps: 0.02,
    krakenBidNotional: 20_000,
    krakenAskNotional: 20_000,
    krakenDepthImbalance: 0.1,
    binanceMid: 45001,
    binanceBidImbalance: 0.1,
    crossVenueLeadBps: 0.2,
    ofi15s: 0.2,
    ofi60s: 0.2,
    ofi300s: 0.2,
    recentFlowUsd60s: 500_000,
    ret1m: 0.001,
    ret5m: 0.002,
    ret15m: 0.003,
    ret1h: 0.008,
    ret4h: 0.02,
    emaFast5m: 45000,
    emaMid5m: 44900,
    emaSlow5m: 44700,
    emaFast15m: 44800,
    emaSlow15m: 44400,
    atrPct5m: atrPct15m * 0.6,
    atrPct15m,
    efficiencyRatio15m: 0.5,
    vwap4h: 44800,
    vwapZScore: 0.5,
    rsi14_5m: 58,
    relStrengthVsBtc1h: 0,
    stale: false,
  });

  const lowVolSize = computePositionNotional('BTC-USD', 100_000, 100_000, 0, makeSnap(0.005), ctx, true, DEFAULT_PARAMS);
  const highVolSize = computePositionNotional('BTC-USD', 100_000, 100_000, 0, makeSnap(0.025), ctx, true, DEFAULT_PARAMS);
  assert.ok(lowVolSize > highVolSize, `expected lowVolSize (${lowVolSize}) > highVolSize (${highVolSize})`);
  assert.ok(lowVolSize <= 28_000);
});

test('exit engine triggers partial trim, breakeven stop, and split-end flatten cleanly', () => {
  const t0 = Date.parse('2026-12-22T15:00:00Z');
  const meta: PositionMeta = {
    symbol: 'SOL-USD',
    regime: 'trend',
    openedAtMs: t0 - 20 * 60_000,
    entryPrice: 100,
    peakPrice: 101.2,
    stopPct: 0.015,
    targetPct: 0.04,
    trailAtrMult: 2.0,
    breakevenArmed: false,
    trimmed: false,
  };
  const baseSnap: MicrostructureSnapshot = {
    symbol: 'SOL-USD',
    tsMs: t0,
    krakenBid: 101.2,
    krakenAsk: 101.22,
    krakenMid: 101.21,
    krakenSpreadBps: 1.9,
    krakenBidNotional: 10_000,
    krakenAskNotional: 10_000,
    krakenDepthImbalance: 0,
    binanceMid: 101.21,
    binanceBidImbalance: 0,
    crossVenueLeadBps: 0,
    ofi15s: 0,
    ofi60s: 0,
    ofi300s: 0,
    recentFlowUsd60s: 50_000,
    ret1m: 0,
    ret5m: 0,
    ret15m: 0,
    ret1h: 0,
    ret4h: 0,
    emaFast5m: 101,
    emaMid5m: 100,
    emaSlow5m: 99,
    emaFast15m: 100,
    emaSlow15m: 98,
    atrPct5m: 0.004,
    atrPct15m: 0.006,
    efficiencyRatio15m: 0.4,
    vwap4h: 100,
    vwapZScore: 1.0,
    rsi14_5m: 60,
    relStrengthVsBtc1h: 0.01,
    stale: false,
  };

  const trimDec = evaluatePositionExit(meta, baseSnap, t0, 3 * 3_600_000, false, false, DEFAULT_PARAMS);
  assert.equal(trimDec.action, 'partial_trim');
  assert.equal(trimDec.trimFraction, 0.5);

  const flatDec = evaluatePositionExit(meta, baseSnap, t0, 15 * 60_000, false, true, DEFAULT_PARAMS);
  assert.equal(flatDec.action, 'full_exit');
  assert.equal(flatDec.reason, 'split_boundary_flatten');
});

test('activity compliance scheduler triggers micro-fill when pace lags', () => {
  const state = createInitialState('abcdef12');
  const tHour7 = Date.parse('2026-12-22T19:00:00Z');
  const ctx = updateSplitRiskContext(state, 100_000, tHour7, DEFAULT_PARAMS);
  assert.equal(needsActivityComplianceFill(2, 4, 5, tHour7, ctx, false, DEFAULT_PARAMS), true);
  assert.equal(needsActivityComplianceFill(8, 12, 13, tHour7, ctx, false, DEFAULT_PARAMS), false);
});
