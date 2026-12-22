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
    tier: 'core',
    weightCap: 0.28,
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
    tier: 'core',
    weightCap: 0.26,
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
    tier: 'core',
    weightCap: 0.24,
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
    tier: 'beta',
    weightCap: 0.20,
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
    tier: 'beta',
    weightCap: 0.18,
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
    tier: 'beta',
    weightCap: 0.16,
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
    tier: 'beta',
    weightCap: 0.18,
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
    tier: 'beta',
    weightCap: 0.16,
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
    tier: 'beta',
    weightCap: 0.18,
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
    tier: 'beta',
    weightCap: 0.16,
  },
  {
    symbol: 'ADA-USD',
    krakenWsSymbol: 'ADA/USD',
    krakenRestPair: 'ADAUSD',
    binanceSymbol: 'ADAUSDT',
    binanceFuturesSymbol: 'ADAUSDT',
    priceTick: 0.000001,
    priceDecimals: 6,
    minQty: 20,
    qtyDecimals: 4,
    maxSpreadBps: 6.5,
    tier: 'beta',
    weightCap: 0.16,
  },
  {
    symbol: 'NEAR-USD',
    krakenWsSymbol: 'NEAR/USD',
    krakenRestPair: 'NEARUSD',
    binanceSymbol: 'NEARUSDT',
    binanceFuturesSymbol: 'NEARUSDT',
    priceTick: 0.0001,
    priceDecimals: 4,
    minQty: 1,
    qtyDecimals: 6,
    maxSpreadBps: 8.0,
    tier: 'beta',
    weightCap: 0.14,
  },
];

export const UNIVERSE_BY_SYMBOL = new Map<string, SymbolSpec>(
  UNIVERSE.map((spec) => [spec.symbol, spec]),
);

export interface StrategyParams {
  evalIntervalMs: number;
  accountSyncMs: number;
  maxConcurrentPositions: number;
  maxGrossExposureNormal: number;
  maxGrossExposureDefensive: number;
  targetVolRiskPerPos: number; // inverse-ATR vol target per position
  minOrderNotionalUsd: number;
  maxSingleOrderNotionalUsd: number;
  feeOneWayBps: number;
  // Macro & breadth filters (calibrated on 20-day OOS Dec 2026 dataset)
  btcCrash12hFloor: number;
  btcCrash4hFloor: number;
  minBreadth4h: number;
  minBreadth12h: number;
  // Medium-horizon momentum leader thresholds
  mom12hMin: number;
  mom4hMin: number;
  mom24hMax: number;
  rs4hMin: number;
  max15mChase: number;
  minOfi15mTrend: number;
  minLiveOfi60s: number;
  // Core oversold dip bounce thresholds (BTC/ETH/SOL)
  dip4hThreshold: number;
  dip1hThreshold: number;
  dipBtc12hFloor: number;
  // Exit & profit-locking parameters
  partialTpTrigger: number;
  breakevenArmTrigger: number;
  breakevenLockReturn: number;
  trailArmTrigger: number;
  minTrailPct: number;
  stopAtrMult: number;
  tpAtrMult: number;
  trailAtrMult: number;
  // Split MPPM(gamma=10) risk shaping
  splitFlattenMinutesBeforeEnd: number;
  splitNoNewEntryMinutesBeforeEnd: number;
  splitProfitLockStart: number;
  splitProfitGivebackCap: number;
  splitSoftDrawdownBrake: number;
  splitHardDrawdownBrake: number;
  // Cooldowns & execution lifecycle
  entryCooldownMs: number;
  stopLossCooldownMs: number;
  minHoldTimeMs: number;
  maxHoldMomMs: number;
  maxHoldDipMs: number;
  limitTimeoutMs: number;
  maxLimitReprices: number;
  // Compliance pacing
  activityMicroNotionalUsd: number;
  targetTotalWindowFills: number;
}

export const DEFAULT_PARAMS: StrategyParams = {
  evalIntervalMs: 10_000,
  accountSyncMs: 15_000,
  maxConcurrentPositions: 3,
  maxGrossExposureNormal: 0.60,
  maxGrossExposureDefensive: 0.28,
  targetVolRiskPerPos: 0.0028,
  minOrderNotionalUsd: 2_200,
  maxSingleOrderNotionalUsd: 26_000,
  feeOneWayBps: 10.0,
  btcCrash12hFloor: -0.020,
  btcCrash4hFloor: -0.013,
  minBreadth4h: 0.50,
  minBreadth12h: 0.45,
  mom12hMin: 0.018,
  mom4hMin: 0.010,
  mom24hMax: 0.068,
  rs4hMin: 0.003,
  max15mChase: 0.0085,
  minOfi15mTrend: 0.02,
  minLiveOfi60s: -0.05,
  dip4hThreshold: -0.019,
  dip1hThreshold: -0.015,
  dipBtc12hFloor: -0.034,
  partialTpTrigger: 0.0110,
  breakevenArmTrigger: 0.0085,
  breakevenLockReturn: 0.0022,
  trailArmTrigger: 0.0100,
  minTrailPct: 0.0070,
  stopAtrMult: 2.3,
  tpAtrMult: 5.5,
  trailAtrMult: 2.0,
  splitFlattenMinutesBeforeEnd: 22,
  splitNoNewEntryMinutesBeforeEnd: 45,
  splitProfitLockStart: 0.0115,
  splitProfitGivebackCap: 0.0040,
  splitSoftDrawdownBrake: -0.0042,
  splitHardDrawdownBrake: -0.0092,
  entryCooldownMs: 35 * 60_000,
  stopLossCooldownMs: 95 * 60_000,
  minHoldTimeMs: 8 * 60_000,
  maxHoldMomMs: 8 * 60 * 60_000,
  maxHoldDipMs: 4.5 * 60 * 60_000,
  limitTimeoutMs: 35_000,
  maxLimitReprices: 2,
  activityMicroNotionalUsd: 450,
  targetTotalWindowFills: 14,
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
