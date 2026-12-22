import type { SymbolSpec } from './types.ts';

export const COMPETITION_SLUG = 'predicted-crypto-race-01';
export const RACE_START_ISO = '2026-12-22T12:00:00Z';
export const SPLIT_BOUNDARY_ISO = '2026-12-23T00:00:00Z';
export const RACE_END_ISO = '2026-12-23T12:00:00Z';

export const RACE_START_MS = Date.parse(RACE_START_ISO);
export const SPLIT_BOUNDARY_MS = Date.parse(SPLIT_BOUNDARY_ISO);
export const RACE_END_MS = Date.parse(RACE_END_ISO);

export const UNIVERSE: readonly SymbolSpec[] = [
  {
    symbol: 'BTC-USD',
    krakenWsSymbol: 'BTC/USD',
    krakenRestPair: 'XXBTZUSD',
    binanceSymbol: 'BTCUSDT',
    binanceFuturesSymbol: 'BTCUSDT',
    priceTick: 0.1,
    priceDecimals: 1,
    minQty: 0.00006,
    qtyDecimals: 8,
    maxSpreadBps: 4.0,
    maxSliceUsd: 4_500,
    tier: 'core',
  },
  {
    symbol: 'ETH-USD',
    krakenWsSymbol: 'ETH/USD',
    krakenRestPair: 'XETHZUSD',
    binanceSymbol: 'ETHUSDT',
    binanceFuturesSymbol: 'ETHUSDT',
    priceTick: 0.01,
    priceDecimals: 2,
    minQty: 0.002,
    qtyDecimals: 8,
    maxSpreadBps: 5.0,
    maxSliceUsd: 3_500,
    tier: 'core',
  },
  {
    symbol: 'SOL-USD',
    krakenWsSymbol: 'SOL/USD',
    krakenRestPair: 'SOLUSD',
    binanceSymbol: 'SOLUSDT',
    binanceFuturesSymbol: 'SOLUSDT',
    priceTick: 0.01,
    priceDecimals: 2,
    minQty: 0.05,
    qtyDecimals: 8,
    maxSpreadBps: 6.5,
    maxSliceUsd: 2_500,
    tier: 'core',
  },
  {
    symbol: 'HYPE-USD',
    krakenWsSymbol: 'HYPE/USD',
    krakenRestPair: 'HYPEUSD',
    binanceSymbol: null,
    binanceFuturesSymbol: 'HYPEUSDT',
    priceTick: 0.01,
    priceDecimals: 2,
    minQty: 0.06,
    qtyDecimals: 6,
    maxSpreadBps: 7.5,
    maxSliceUsd: 1_200,
    tier: 'leader',
  },
  {
    symbol: 'ZEC-USD',
    krakenWsSymbol: 'ZEC/USD',
    krakenRestPair: 'XZECZUSD',
    binanceSymbol: 'ZECUSDT',
    binanceFuturesSymbol: 'ZECUSDT',
    priceTick: 0.01,
    priceDecimals: 2,
    minQty: 0.004,
    qtyDecimals: 6,
    maxSpreadBps: 8.5,
    maxSliceUsd: 1_000,
    tier: 'leader',
  },
  {
    symbol: 'XRP-USD',
    krakenWsSymbol: 'XRP/USD',
    krakenRestPair: 'XXRPZUSD',
    binanceSymbol: 'XRPUSDT',
    binanceFuturesSymbol: 'XRPUSDT',
    priceTick: 0.00001,
    priceDecimals: 5,
    minQty: 4,
    qtyDecimals: 6,
    maxSpreadBps: 6.5,
    maxSliceUsd: 2_000,
    tier: 'leader',
  },
  {
    symbol: 'LTC-USD',
    krakenWsSymbol: 'LTC/USD',
    krakenRestPair: 'XLTCZUSD',
    binanceSymbol: 'LTCUSDT',
    binanceFuturesSymbol: 'LTCUSDT',
    priceTick: 0.01,
    priceDecimals: 2,
    minQty: 0.08,
    qtyDecimals: 6,
    maxSpreadBps: 8.0,
    maxSliceUsd: 1_200,
    tier: 'leader',
  },
  {
    symbol: 'TAO-USD',
    krakenWsSymbol: 'TAO/USD',
    krakenRestPair: 'TAOUSD',
    binanceSymbol: 'TAOUSDT',
    binanceFuturesSymbol: 'TAOUSDT',
    priceTick: 0.0001,
    priceDecimals: 4,
    minQty: 0.025,
    qtyDecimals: 6,
    maxSpreadBps: 8.5,
    maxSliceUsd: 800,
    tier: 'leader',
  },
  {
    symbol: 'LINK-USD',
    krakenWsSymbol: 'LINK/USD',
    krakenRestPair: 'LINKUSD',
    binanceSymbol: 'LINKUSDT',
    binanceFuturesSymbol: 'LINKUSDT',
    priceTick: 0.00001,
    priceDecimals: 5,
    minQty: 0.35,
    qtyDecimals: 6,
    maxSpreadBps: 7.5,
    maxSliceUsd: 1_200,
    tier: 'leader',
  },
  {
    symbol: 'SUI-USD',
    krakenWsSymbol: 'SUI/USD',
    krakenRestPair: 'SUIUSD',
    binanceSymbol: 'SUIUSDT',
    binanceFuturesSymbol: 'SUIUSDT',
    priceTick: 0.0001,
    priceDecimals: 4,
    minQty: 5,
    qtyDecimals: 6,
    maxSpreadBps: 8.0,
    maxSliceUsd: 1_500,
    tier: 'leader',
  },
];

export const UNIVERSE_BY_SYMBOL = new Map<string, SymbolSpec>(
  UNIVERSE.map((spec) => [spec.symbol, spec]),
);

export interface StrategyParams {
  evalIntervalMs: number;
  // High-utilization campaign deployment (beats passive low-exposure bots)
  fullGrossTarget: number;       // 0.94 (94% deployed in normal regime)
  dumpLeg1GrossTarget: number;   // 0.56 (Leg 1 if acute dump at open)
  eliteLeaderShare: number;      // 0.18 (optional tilt into strongest breakout leader)
  coreWeights: {
    btc: number;
    eth: number;
    sol: number;
  };
  // Prompt anti-waterfall entry timing (NEVER sits idle for hours!)
  entryMaxWaitMinutes: number;   // deploy promptly within <= 35 min unless active waterfall
  acuteDump4hThreshold: number;  // -1.8%
  acuteDump1hThreshold: number;  // -0.5%
  redFlush1mThreshold: number;   // -0.25%
  leg2DipTrigger: number;        // -1.1% from leg 1 BTC price + bounce
  leg2BreakoutTrigger: number;   // +0.4% from leg 1 BTC price + positive OFI
  // Elite momentum leader eligibility
  leaderMin4hRet: number;        // +1.5%
  leaderMin12hRet: number;       // +1.0%
  leaderMax12hRet: number;       // +8.5% (avoid exhausted spikes)
  leaderMinRs4h: number;         // +1.0% over BTC
  leaderMinOfi60s: number;       // +0.04
  // Instant Floor-Lock & Uncapped Runner (beats #1's +0.70% hard cap!)
  profitArmReturn: number;       // +0.75% net split gain arms floor immediately
  profitFloorReturn: number;     // +0.64% guaranteed floor once armed
  trailLowWidth: number;         // 0.19% trail below peak between +0.75% and +1.45%
  trailHighPeakThreshold: number;// +1.45% widens trail slightly to let runners fly
  trailHighWidth: number;        // 0.34% trail above +1.45%
  hardCapReturn: number;         // +5.50% extreme windfall bank
  catastropheStopReturn: number; // -2.60% hard split catastrophe floor
  // Real-time Binance dump front-runner when already in profit
  dumpFrontRunMinRet: number;    // +0.72%
  dumpFrontRunOfi60s: number;    // -0.52
  dumpFrontRunLeadBps: number;   // -5.0
  // Split boundary protection
  splitFlattenMinutesBeforeEnd: number;
  splitNoNewEntryMinutesBeforeEnd: number;
  // Smart Kraken-depth-safe slicing
  sliceSpacingMs: number;
  minResidualUsd: number;
  limitTimeoutMs: number;
  targetMinWindowFills: number;
}

export const DEFAULT_PARAMS: StrategyParams = {
  evalIntervalMs: 5_000,
  fullGrossTarget: 0.94,
  dumpLeg1GrossTarget: 0.56,
  eliteLeaderShare: 0.18,
  coreWeights: { btc: 0.44, eth: 0.32, sol: 0.24 },
  entryMaxWaitMinutes: 35,
  acuteDump4hThreshold: -0.018,
  acuteDump1hThreshold: -0.005,
  redFlush1mThreshold: -0.0025,
  leg2DipTrigger: -0.011,
  leg2BreakoutTrigger: 0.004,
  leaderMin4hRet: 0.015,
  leaderMin12hRet: 0.010,
  leaderMax12hRet: 0.085,
  leaderMinRs4h: 0.010,
  leaderMinOfi60s: 0.04,
  profitArmReturn: 0.0075,
  profitFloorReturn: 0.0064,
  trailLowWidth: 0.0019,
  trailHighPeakThreshold: 0.0145,
  trailHighWidth: 0.0034,
  hardCapReturn: 0.055,
  catastropheStopReturn: -0.026,
  dumpFrontRunMinRet: 0.0072,
  dumpFrontRunOfi60s: -0.52,
  dumpFrontRunLeadBps: -5.0,
  splitFlattenMinutesBeforeEnd: 18,
  splitNoNewEntryMinutesBeforeEnd: 75,
  sliceSpacingMs: 1_400,
  minResidualUsd: 250,
  limitTimeoutMs: 12_000,
  targetMinWindowFills: 14,
};

export function formatPrice(price: number, spec: SymbolSpec): string {
  const ticks = Math.round(price / spec.priceTick);
  const rounded = Math.max(spec.priceTick, ticks * spec.priceTick);
  return rounded.toFixed(spec.priceDecimals);
}

export function formatQty(qty: number, spec: SymbolSpec): string {
  const factor = 10 ** spec.qtyDecimals;
  const floored = Math.floor(qty * factor) / factor;
  if (floored <= 0) return '0';
  const fixed = floored.toFixed(spec.qtyDecimals);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}
