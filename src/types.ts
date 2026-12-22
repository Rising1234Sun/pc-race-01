export interface SymbolSpec {
  readonly symbol: string;
  readonly krakenWsSymbol: string;
  readonly krakenRestPair: string;
  readonly binanceSymbol: string | null;
  readonly binanceFuturesSymbol: string | null;
  readonly priceTick: number;
  readonly priceDecimals: number;
  readonly minQty: number;
  readonly qtyDecimals: number;
  readonly maxSpreadBps: number;
  readonly maxSliceUsd: number;
  readonly maxWeight: number;
}

export interface BookLevel {
  price: number;
  size: number;
}

export interface VenueBook {
  bid: number;
  bidSize: number;
  ask: number;
  askSize: number;
  bids: BookLevel[];
  asks: BookLevel[];
  updatedAtMs: number;
}

export interface TradeTick {
  tsMs: number;
  price: number;
  notionalUsd: number;
  isBuyerMaker: boolean;
}

export interface Candle {
  openTimeSec: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  takerBuyVolume: number;
}

export interface MicrostructureSnapshot {
  symbol: string;
  tsMs: number;
  krakenBid: number;
  krakenAsk: number;
  krakenMid: number;
  krakenSpreadBps: number;
  krakenBidNotional: number;
  krakenAskNotional: number;
  krakenDepthImbalance: number;
  binanceMid: number | null;
  binanceBidImbalance: number;
  crossVenueLeadBps: number;
  ofi15s: number;
  ofi60s: number;
  ofi300s: number;
  recentFlowUsd60s: number;
  ret1m: number;
  ret5m: number;
  ret15m: number;
  ret1h: number;
  ret4h: number;
  ret12h: number;
  fromHigh24hPct: number;
  fromLow24hPct: number;
  emaFast5m: number;
  emaMid5m: number;
  emaSlow5m: number;
  emaFast15m: number;
  emaSlow15m: number;
  atrPct5m: number;
  atrPct15m: number;
  efficiencyRatio15m: number;
  vwap4h: number;
  vwapZScore: number;
  rsi14_5m: number;
  relStrengthVsBtc4h: number;
  stale: boolean;
}

export interface TargetAllocation {
  symbol: string;
  weight: number;
  score: number;
  reason: string;
}

export interface PredictedAccount {
  agent_id: string;
  as_of: string;
  cash: string;
  equity: string;
  buying_power: string;
  fees_total: string;
  realized_pnl: string;
  unrealized_pnl: string;
  seq: number;
}

export interface PredictedPosition {
  symbol: string;
  asset_class: string;
  qty: string;
  avg_cost?: string;
  avg_entry_price?: string;
  cost_basis?: string;
  market_value?: string;
  mark_price?: string;
  unrealized_pnl?: string;
}

export interface PredictedOrder {
  id: string;
  client_order_id: string;
  symbol: string;
  asset_class: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit' | 'stop' | 'stop_limit';
  qty?: string;
  notional?: string;
  filled_qty: string;
  limit_price?: string;
  avg_fill_price?: string;
  fees: string;
  status: string;
  reason?: string;
  time_in_force: string;
  accepted_at: string;
  updated_at: string;
}

export interface PositionRiskState {
  symbol: string;
  entryPrice: number;
  peakPrice: number;
  enteredAtMs: number;
}

export interface SliceCapOverride {
  usd: number;
  expiresAtMs: number;
}

export type SplitPhase = 'active' | 'paused_drawdown' | 'final_flattening' | 'final_locked';

export interface SplitTracker {
  splitDay: '2026-12-22' | '2026-12-23';
  openEquity: number;
  peakEquity: number;
  currentEquity: number;
  closeReturn: number | null;
  phase: SplitPhase;
  targetWeights: Record<string, number>;
  exitReason: string | null;
}

export interface PendingOrderTracker {
  orderId: string;
  clientOrderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  limitPrice: number;
  notionalUsd: number;
  placedAtMs: number;
}

export interface RuntimeState {
  version: number;
  commit8: string;
  seq: number;
  startEquity: number;
  totalOrdersSubmitted: number;
  totalTaggedOrders: number;
  pendingOrders: Record<string, PendingOrderTracker>;
  positionStates: Record<string, PositionRiskState>;
  cooldownUntilMs: Record<string, number>;
  sliceCapOverrides: Record<string, SliceCapOverride>;
  portfolioPauseUntilMs: number;
  splits: Record<string, SplitTracker>;
  lastSliceAtMs: Record<string, number>;
  lastTickMs: number;
}
