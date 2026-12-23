import type { SymbolSpec } from './types.ts';

export const COMPETITION_SLUG = 'predicted-crypto-race-01';
export const RACE_START_ISO = '2026-12-22T12:00:00Z';
export const SPLIT_BOUNDARY_ISO = '2026-12-23T00:00:00Z';
export const RACE_END_ISO = '2026-12-23T12:00:00Z';

export const RACE_START_MS = Date.parse(RACE_START_ISO);
export const SPLIT_BOUNDARY_MS = Date.parse(SPLIT_BOUNDARY_ISO);
export const RACE_END_MS = Date.parse(RACE_END_ISO);

// Top 15 deepest Kraken USD crypto pairs (>= $3M 24h Kraken volume) for fast, low-friction execution
export const UNIVERSE: readonly SymbolSpec[] = [
  { symbol: 'BTC-USD', krakenWsSymbol: 'BTC/USD', krakenRestPair: 'XXBTZUSD', binanceSymbol: 'BTCUSDT', binanceFuturesSymbol: 'BTCUSDT', priceTick: 0.1, priceDecimals: 1, minQty: 0.00006, qtyDecimals: 8, maxSpreadBps: 8, maxSliceUsd: 6_000, maxWeight: 0.50 },
  { symbol: 'ETH-USD', krakenWsSymbol: 'ETH/USD', krakenRestPair: 'XETHZUSD', binanceSymbol: 'ETHUSDT', binanceFuturesSymbol: 'ETHUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.002, qtyDecimals: 8, maxSpreadBps: 8, maxSliceUsd: 5_000, maxWeight: 0.50 },
  { symbol: 'ZEC-USD', krakenWsSymbol: 'ZEC/USD', krakenRestPair: 'XZECZUSD', binanceSymbol: 'ZECUSDT', binanceFuturesSymbol: 'ZECUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.004, qtyDecimals: 8, maxSpreadBps: 18, maxSliceUsd: 3_500, maxWeight: 0.55 },
  { symbol: 'SOL-USD', krakenWsSymbol: 'SOL/USD', krakenRestPair: 'SOLUSD', binanceSymbol: 'SOLUSDT', binanceFuturesSymbol: 'SOLUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.05, qtyDecimals: 8, maxSpreadBps: 12, maxSliceUsd: 3_500, maxWeight: 0.55 },
  { symbol: 'XRP-USD', krakenWsSymbol: 'XRP/USD', krakenRestPair: 'XXRPZUSD', binanceSymbol: 'XRPUSDT', binanceFuturesSymbol: 'XRPUSDT', priceTick: 0.00001, priceDecimals: 5, minQty: 4, qtyDecimals: 8, maxSpreadBps: 12, maxSliceUsd: 3_000, maxWeight: 0.50 },
  { symbol: 'HYPE-USD', krakenWsSymbol: 'HYPE/USD', krakenRestPair: 'HYPEUSD', binanceSymbol: 'HYPEUSDT', binanceFuturesSymbol: 'HYPEUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.06, qtyDecimals: 8, maxSpreadBps: 15, maxSliceUsd: 2_200, maxWeight: 0.48 },
  { symbol: 'NEAR-USD', krakenWsSymbol: 'NEAR/USD', krakenRestPair: 'NEARUSD', binanceSymbol: 'NEARUSDT', binanceFuturesSymbol: 'NEARUSDT', priceTick: 0.0001, priceDecimals: 4, minQty: 1, qtyDecimals: 8, maxSpreadBps: 18, maxSliceUsd: 2_000, maxWeight: 0.45 },
  { symbol: 'ALGO-USD', krakenWsSymbol: 'ALGO/USD', krakenRestPair: 'ALGOUSD', binanceSymbol: 'ALGOUSDT', binanceFuturesSymbol: 'ALGOUSDT', priceTick: 0.00001, priceDecimals: 5, minQty: 41, qtyDecimals: 8, maxSpreadBps: 20, maxSliceUsd: 1_800, maxWeight: 0.45 },
  { symbol: 'SUI-USD', krakenWsSymbol: 'SUI/USD', krakenRestPair: 'SUIUSD', binanceSymbol: 'SUIUSDT', binanceFuturesSymbol: 'SUIUSDT', priceTick: 0.0001, priceDecimals: 4, minQty: 5, qtyDecimals: 5, maxSpreadBps: 15, maxSliceUsd: 2_000, maxWeight: 0.45 },
  { symbol: 'TAO-USD', krakenWsSymbol: 'TAO/USD', krakenRestPair: 'TAOUSD', binanceSymbol: 'TAOUSDT', binanceFuturesSymbol: 'TAOUSDT', priceTick: 0.0001, priceDecimals: 4, minQty: 0.025, qtyDecimals: 5, maxSpreadBps: 18, maxSliceUsd: 1_600, maxWeight: 0.42 },
  { symbol: 'ADA-USD', krakenWsSymbol: 'ADA/USD', krakenRestPair: 'ADAUSD', binanceSymbol: 'ADAUSDT', binanceFuturesSymbol: 'ADAUSDT', priceTick: 0.000001, priceDecimals: 6, minQty: 20, qtyDecimals: 8, maxSpreadBps: 16, maxSliceUsd: 1_800, maxWeight: 0.42 },
  { symbol: 'DOGE-USD', krakenWsSymbol: 'DOGE/USD', krakenRestPair: 'XDGUSD', binanceSymbol: 'DOGEUSDT', binanceFuturesSymbol: 'DOGEUSDT', priceTick: 0.0000001, priceDecimals: 7, minQty: 50, qtyDecimals: 8, maxSpreadBps: 15, maxSliceUsd: 2_000, maxWeight: 0.45 },
  { symbol: 'LTC-USD', krakenWsSymbol: 'LTC/USD', krakenRestPair: 'XLTCZUSD', binanceSymbol: 'LTCUSDT', binanceFuturesSymbol: 'LTCUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.08, qtyDecimals: 8, maxSpreadBps: 16, maxSliceUsd: 1_600, maxWeight: 0.40 },
  { symbol: 'VVV-USD', krakenWsSymbol: 'VVV/USD', krakenRestPair: 'VVVUSD', binanceSymbol: null, binanceFuturesSymbol: 'VVVUSDT', priceTick: 0.001, priceDecimals: 3, minQty: 0.2, qtyDecimals: 5, maxSpreadBps: 18, maxSliceUsd: 1_400, maxWeight: 0.40 },
  { symbol: 'LINK-USD', krakenWsSymbol: 'LINK/USD', krakenRestPair: 'LINKUSD', binanceSymbol: 'LINKUSDT', binanceFuturesSymbol: 'LINKUSDT', priceTick: 0.00001, priceDecimals: 5, minQty: 0.35, qtyDecimals: 8, maxSpreadBps: 16, maxSliceUsd: 1_400, maxWeight: 0.38 },
];

export const UNIVERSE_BY_SYMBOL = new Map<string, SymbolSpec>(
  UNIVERSE.map((spec) => [spec.symbol, spec]),
);

export interface StrategyParams {
  evalIntervalMs: number;
  grossTarget: number;
  maxHoldings: number;
  slotWeights: readonly [number, number, number];
  positionHardStopPct: number;
  trailArmPct: number;
  trailWidthBase: number;
  trailHighGainThreshold: number;
  trailWidthHigh: number;
  trailMonsterGainThreshold: number;
  trailWidthMonster: number;
  endgameTightenMinutes: number;
  trailWidthEndgame: number;
  minHoldBeforeRotateMs: number;
  rotateScoreRatio: number;
  rotateMinRet1hEdge: number;
  stopCooldownMs: number;
  portfolioCatastrophePct: number;
  splitCatastrophePct: number;
  portfolioPauseMs: number;
  finalFlattenMinutesBeforeRaceEnd: number;
  noNewEntryMinutesBeforeRaceEnd: number;
  sliceSpacingMs: number;
  minResidualUsd: number;
  limitTimeoutMs: number;
  maxSingleOrderEquityFrac: number;
  minEntryRet1h: number;
  minEntryRet15m: number;
  minEntryRet5m: number;
  minEntryOfi60s: number;
  targetMinWindowFills: number;
}

export const DEFAULT_PARAMS: StrategyParams = {
  evalIntervalMs: 5_000,
  grossTarget: 0.95,
  maxHoldings: 2,
  slotWeights: [0.55, 0.40, 0.0],
  positionHardStopPct: -0.025,
  trailArmPct: 0.028,
  trailWidthBase: 0.018,
  trailHighGainThreshold: 0.070,
  trailWidthHigh: 0.025,
  trailMonsterGainThreshold: 0.150,
  trailWidthMonster: 0.022,
  endgameTightenMinutes: 90,
  trailWidthEndgame: 0.012,
  minHoldBeforeRotateMs: 25 * 60_000,
  rotateScoreRatio: 1.65,
  rotateMinRet1hEdge: 0.022,
  stopCooldownMs: 12 * 60_000,
  portfolioCatastrophePct: -0.045,
  splitCatastrophePct: -0.045,
  portfolioPauseMs: 20 * 60_000,
  finalFlattenMinutesBeforeRaceEnd: 15,
  noNewEntryMinutesBeforeRaceEnd: 40,
  sliceSpacingMs: 1_200,
  minResidualUsd: 350,
  limitTimeoutMs: 10_000,
  maxSingleOrderEquityFrac: 0.15,
  minEntryRet1h: 0.0025,
  minEntryRet15m: 0.0020,
  minEntryRet5m: -0.0020,
  minEntryOfi60s: 0.02,
  targetMinWindowFills: 12,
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
