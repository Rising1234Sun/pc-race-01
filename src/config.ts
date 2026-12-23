import type { SymbolSpec } from './types.ts';

export const COMPETITION_SLUG = 'predicted-crypto-race-01';
export const RACE_START_ISO = '2026-12-22T12:00:00Z';
export const SPLIT_BOUNDARY_ISO = '2026-12-23T00:00:00Z';
export const RACE_END_ISO = '2026-12-23T12:00:00Z';

export const RACE_START_MS = Date.parse(RACE_START_ISO);
export const SPLIT_BOUNDARY_MS = Date.parse(SPLIT_BOUNDARY_ISO);
export const RACE_END_MS = Date.parse(RACE_END_ISO);

// Complete 27 tradeable Kraken USD crypto universe (excludes only stablecoins EURC/SOFID & gold PAXG)
export const UNIVERSE: readonly SymbolSpec[] = [
  { symbol: 'XMR-USD', krakenWsSymbol: 'XMR/USD', krakenRestPair: 'XXMRZUSD', binanceSymbol: null, binanceFuturesSymbol: 'XMRUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.013, qtyDecimals: 8, maxSpreadBps: 24, maxSliceUsd: 1_800, maxWeight: 0.46 },
  { symbol: 'VVV-USD', krakenWsSymbol: 'VVV/USD', krakenRestPair: 'VVVUSD', binanceSymbol: null, binanceFuturesSymbol: 'VVVUSDT', priceTick: 0.001, priceDecimals: 3, minQty: 0.2, qtyDecimals: 5, maxSpreadBps: 20, maxSliceUsd: 1_600, maxWeight: 0.44 },
  { symbol: 'TAO-USD', krakenWsSymbol: 'TAO/USD', krakenRestPair: 'TAOUSD', binanceSymbol: 'TAOUSDT', binanceFuturesSymbol: 'TAOUSDT', priceTick: 0.0001, priceDecimals: 4, minQty: 0.025, qtyDecimals: 5, maxSpreadBps: 18, maxSliceUsd: 2_000, maxWeight: 0.46 },
  { symbol: 'STRK-USD', krakenWsSymbol: 'STRK/USD', krakenRestPair: 'STRKUSD', binanceSymbol: 'STRKUSDT', binanceFuturesSymbol: 'STRKUSDT', priceTick: 0.00001, priceDecimals: 5, minQty: 200, qtyDecimals: 5, maxSpreadBps: 26, maxSliceUsd: 1_100, maxWeight: 0.30 },
  { symbol: 'ZEC-USD', krakenWsSymbol: 'ZEC/USD', krakenRestPair: 'XZECZUSD', binanceSymbol: 'ZECUSDT', binanceFuturesSymbol: 'ZECUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.004, qtyDecimals: 8, maxSpreadBps: 20, maxSliceUsd: 4_000, maxWeight: 0.50 },
  { symbol: 'SOL-USD', krakenWsSymbol: 'SOL/USD', krakenRestPair: 'SOLUSD', binanceSymbol: 'SOLUSDT', binanceFuturesSymbol: 'SOLUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.05, qtyDecimals: 8, maxSpreadBps: 12, maxSliceUsd: 3_500, maxWeight: 0.48 },
  { symbol: 'XRP-USD', krakenWsSymbol: 'XRP/USD', krakenRestPair: 'XXRPZUSD', binanceSymbol: 'XRPUSDT', binanceFuturesSymbol: 'XRPUSDT', priceTick: 0.00001, priceDecimals: 5, minQty: 4, qtyDecimals: 8, maxSpreadBps: 12, maxSliceUsd: 3_500, maxWeight: 0.48 },
  { symbol: 'HYPE-USD', krakenWsSymbol: 'HYPE/USD', krakenRestPair: 'HYPEUSD', binanceSymbol: 'HYPEUSDT', binanceFuturesSymbol: 'HYPEUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.06, qtyDecimals: 8, maxSpreadBps: 16, maxSliceUsd: 2_500, maxWeight: 0.46 },
  { symbol: 'NEAR-USD', krakenWsSymbol: 'NEAR/USD', krakenRestPair: 'NEARUSD', binanceSymbol: 'NEARUSDT', binanceFuturesSymbol: 'NEARUSDT', priceTick: 0.0001, priceDecimals: 4, minQty: 1, qtyDecimals: 8, maxSpreadBps: 18, maxSliceUsd: 2_200, maxWeight: 0.44 },
  { symbol: 'ALGO-USD', krakenWsSymbol: 'ALGO/USD', krakenRestPair: 'ALGOUSD', binanceSymbol: 'ALGOUSDT', binanceFuturesSymbol: 'ALGOUSDT', priceTick: 0.00001, priceDecimals: 5, minQty: 41, qtyDecimals: 8, maxSpreadBps: 20, maxSliceUsd: 2_000, maxWeight: 0.42 },
  { symbol: 'SUI-USD', krakenWsSymbol: 'SUI/USD', krakenRestPair: 'SUIUSD', binanceSymbol: 'SUIUSDT', binanceFuturesSymbol: 'SUIUSDT', priceTick: 0.0001, priceDecimals: 4, minQty: 5, qtyDecimals: 5, maxSpreadBps: 16, maxSliceUsd: 2_000, maxWeight: 0.44 },
  { symbol: 'DOGE-USD', krakenWsSymbol: 'DOGE/USD', krakenRestPair: 'XDGUSD', binanceSymbol: 'DOGEUSDT', binanceFuturesSymbol: 'DOGEUSDT', priceTick: 0.0000001, priceDecimals: 7, minQty: 50, qtyDecimals: 8, maxSpreadBps: 15, maxSliceUsd: 2_200, maxWeight: 0.44 },
  { symbol: 'ADA-USD', krakenWsSymbol: 'ADA/USD', krakenRestPair: 'ADAUSD', binanceSymbol: 'ADAUSDT', binanceFuturesSymbol: 'ADAUSDT', priceTick: 0.000001, priceDecimals: 6, minQty: 20, qtyDecimals: 8, maxSpreadBps: 16, maxSliceUsd: 2_000, maxWeight: 0.42 },
  { symbol: 'LTC-USD', krakenWsSymbol: 'LTC/USD', krakenRestPair: 'XLTCZUSD', binanceSymbol: 'LTCUSDT', binanceFuturesSymbol: 'LTCUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.08, qtyDecimals: 8, maxSpreadBps: 16, maxSliceUsd: 1_800, maxWeight: 0.36 },
  { symbol: 'LINK-USD', krakenWsSymbol: 'LINK/USD', krakenRestPair: 'LINKUSD', binanceSymbol: 'LINKUSDT', binanceFuturesSymbol: 'LINKUSDT', priceTick: 0.00001, priceDecimals: 5, minQty: 0.35, qtyDecimals: 8, maxSpreadBps: 16, maxSliceUsd: 1_600, maxWeight: 0.38 },
  { symbol: 'NIGHT-USD', krakenWsSymbol: 'NIGHT/USD', krakenRestPair: 'NIGHTUSD', binanceSymbol: null, binanceFuturesSymbol: null, priceTick: 0.00001, priceDecimals: 5, minQty: 100, qtyDecimals: 5, maxSpreadBps: 18, maxSliceUsd: 1_100, maxWeight: 0.28 },
  { symbol: 'ENA-USD', krakenWsSymbol: 'ENA/USD', krakenRestPair: 'ENAUSD', binanceSymbol: 'ENAUSDT', binanceFuturesSymbol: 'ENAUSDT', priceTick: 0.0001, priceDecimals: 4, minQty: 50, qtyDecimals: 5, maxSpreadBps: 18, maxSliceUsd: 1_100, maxWeight: 0.30 },
  { symbol: 'QNT-USD', krakenWsSymbol: 'QNT/USD', krakenRestPair: 'QNTUSD', binanceSymbol: 'QNTUSDT', binanceFuturesSymbol: 'QNTUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.035, qtyDecimals: 8, maxSpreadBps: 20, maxSliceUsd: 1_000, maxWeight: 0.28 },
  { symbol: 'INJ-USD', krakenWsSymbol: 'INJ/USD', krakenRestPair: 'INJUSD', binanceSymbol: 'INJUSDT', binanceFuturesSymbol: 'INJUSDT', priceTick: 0.001, priceDecimals: 3, minQty: 0.8, qtyDecimals: 8, maxSpreadBps: 18, maxSliceUsd: 1_100, maxWeight: 0.30 },
  { symbol: 'AVAX-USD', krakenWsSymbol: 'AVAX/USD', krakenRestPair: 'AVAXUSD', binanceSymbol: 'AVAXUSDT', binanceFuturesSymbol: 'AVAXUSDT', priceTick: 0.001, priceDecimals: 3, minQty: 0.5, qtyDecimals: 8, maxSpreadBps: 18, maxSliceUsd: 1_200, maxWeight: 0.32 },
  { symbol: 'PEPE-USD', krakenWsSymbol: 'PEPE/USD', krakenRestPair: 'PEPEUSD', binanceSymbol: 'PEPEUSDT', binanceFuturesSymbol: null, priceTick: 0.000000001, priceDecimals: 9, minQty: 1_100_000, qtyDecimals: 5, maxSpreadBps: 18, maxSliceUsd: 1_100, maxWeight: 0.30 },
  { symbol: 'XLM-USD', krakenWsSymbol: 'XLM/USD', krakenRestPair: 'XXLMZUSD', binanceSymbol: 'XLMUSDT', binanceFuturesSymbol: 'XLMUSDT', priceTick: 0.000001, priceDecimals: 6, minQty: 25, qtyDecimals: 8, maxSpreadBps: 18, maxSliceUsd: 1_200, maxWeight: 0.30 },
  { symbol: 'AAVE-USD', krakenWsSymbol: 'AAVE/USD', krakenRestPair: 'AAVEUSD', binanceSymbol: 'AAVEUSDT', binanceFuturesSymbol: 'AAVEUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.03, qtyDecimals: 8, maxSpreadBps: 18, maxSliceUsd: 1_000, maxWeight: 0.26 },
  { symbol: 'UNI-USD', krakenWsSymbol: 'UNI/USD', krakenRestPair: 'UNIUSD', binanceSymbol: 'UNIUSDT', binanceFuturesSymbol: 'UNIUSDT', priceTick: 0.0001, priceDecimals: 4, minQty: 0.7, qtyDecimals: 8, maxSpreadBps: 20, maxSliceUsd: 900, maxWeight: 0.24 },
  { symbol: 'TRX-USD', krakenWsSymbol: 'TRX/USD', krakenRestPair: 'TRXUSD', binanceSymbol: 'TRXUSDT', binanceFuturesSymbol: 'TRXUSDT', priceTick: 0.000001, priceDecimals: 6, minQty: 16, qtyDecimals: 8, maxSpreadBps: 14, maxSliceUsd: 1_200, maxWeight: 0.22 },
  { symbol: 'BTC-USD', krakenWsSymbol: 'BTC/USD', krakenRestPair: 'XXBTZUSD', binanceSymbol: 'BTCUSDT', binanceFuturesSymbol: 'BTCUSDT', priceTick: 0.1, priceDecimals: 1, minQty: 0.00006, qtyDecimals: 8, maxSpreadBps: 8, maxSliceUsd: 6_000, maxWeight: 0.45 },
  { symbol: 'ETH-USD', krakenWsSymbol: 'ETH/USD', krakenRestPair: 'XETHZUSD', binanceSymbol: 'ETHUSDT', binanceFuturesSymbol: 'ETHUSDT', priceTick: 0.01, priceDecimals: 2, minQty: 0.002, qtyDecimals: 8, maxSpreadBps: 8, maxSliceUsd: 5_000, maxWeight: 0.45 },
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
  portfolioWindfallArmPct: number;
  portfolioWindfallTrailPct: number;
  finalFlattenMinutesBeforeRaceEnd: number;
  noNewEntryMinutesBeforeRaceEnd: number;
  sliceSpacingMs: number;
  minResidualUsd: number;
  limitTimeoutMs: number;
  maxSingleOrderEquityFrac: number;
  minEntryRet1h: number;
  minEntryRet15m: number;
  minEntryRet5m: number;
  targetMinWindowFills: number;
}

export const DEFAULT_PARAMS: StrategyParams = {
  evalIntervalMs: 5_000,
  grossTarget: 0.98,
  maxHoldings: 3,
  slotWeights: [0.46, 0.34, 0.18],
  positionHardStopPct: -0.028,
  trailArmPct: 0.032,
  trailWidthBase: 0.017,
  trailHighGainThreshold: 0.075,
  trailWidthHigh: 0.022,
  trailMonsterGainThreshold: 0.140,
  trailWidthMonster: 0.018,
  endgameTightenMinutes: 60,
  trailWidthEndgame: 0.010,
  minHoldBeforeRotateMs: 15 * 60_000,
  rotateScoreRatio: 1.55,
  rotateMinRet1hEdge: 0.018,
  stopCooldownMs: 10 * 60_000,
  portfolioCatastrophePct: -0.048,
  splitCatastrophePct: -0.048,
  portfolioPauseMs: 15 * 60_000,
  portfolioWindfallArmPct: 0.085,
  portfolioWindfallTrailPct: 0.016,
  finalFlattenMinutesBeforeRaceEnd: 12,
  noNewEntryMinutesBeforeRaceEnd: 30,
  sliceSpacingMs: 1_100,
  minResidualUsd: 350,
  limitTimeoutMs: 10_000,
  maxSingleOrderEquityFrac: 0.16,
  minEntryRet1h: 0.003,
  minEntryRet15m: 0.0005,
  minEntryRet5m: -0.004,
  targetMinWindowFills: 12,
};

export function formatPrice(price: number, spec: SymbolSpec): string {
  const ticks = Math.round(price / spec.priceTick);
  const rounded = Math.max(spec.priceTick, ticks * spec.priceTick);
  return rounded.toFixed(spec.priceDecimals);
}

export function formatQty(qty: number, spec: SymbolSpec): string {
  const factor = 10 ** spec.qtyDecimals;
  const floored = Math.floor(qty * factor + 1e-6) / factor;
  if (floored <= 0) return '0';
  const fixed = floored.toFixed(spec.qtyDecimals);
  return fixed.includes('.') ? fixed.replace(/\.?0+$/, '') : fixed;
}
