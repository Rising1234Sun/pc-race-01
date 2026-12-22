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
  readonly tier: 'core' | 'beta' | 'defensive';
  readonly weightCap: number;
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
  isBuyerMaker: boolean; // false => aggressive buy, true => aggressive sell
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
  krakenDepthImbalance: number; // [-1, 1] across top 5 levels
  binanceMid: number | null;
  binanceBidImbalance: number; // [-1, 1]
  crossVenueLeadBps: number; // relative to BTC/ETH median USDT-USD basis
  ofi15s: number; // [-1, 1] signed aggressive flow
  ofi60s: number; // [-1, 1]
  ofi300s: number; // [-1, 1]
  recentFlowUsd60s: number;
  ret1m: number;
  ret5m: number;
  ret15m: number;
  ret1h: number;
  ret4h: number;
  emaFast5m: number;
  emaMid5m: number;
  emaSlow5m: number;
  emaFast15m: number;
  emaSlow15m: number;
  atrPct5m: number;
  atrPct15m: number;
  efficiencyRatio15m: number; // [0, 1]
  vwap4h: number;
  vwapZScore: number;
  rsi14_5m: number;
  relStrengthVsBtc1h: number;
  stale: boolean;
}

export type EntryRegime = 'trend' | 'snapback' | 'defensive' | 'activity';

export interface SignalDecision {
  symbol: string;
  regime: EntryRegime | 'none';
  score: number;
  confidence: number; // [0, 1]
  stopPct: number;
  targetPct: number;
  trailAtrMult: number;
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
  avg_entry_price?: string;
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

export interface PositionMeta {
  symbol: string;
  regime: EntryRegime;
  openedAtMs: number;
  entryPrice: number;
  peakPrice: number;
  stopPct: number;
  targetPct: number;
  trailAtrMult: number;
  breakevenArmed: boolean;
  trimmed: boolean;
  lastOrderId?: string;
}

export interface SplitTracker {
  splitDay: string; // '2026-12-22' or '2026-12-23'
  openEquity: number;
  peakEquity: number;
  currentEquity: number;
  ratchetFloorReturn: number | null;
  haltedUntilMs: number;
  fillsInSplit: number;
}

export interface PendingOrderTracker {
  orderId: string;
  clientOrderId: string;
  symbol: string;
  side: 'buy' | 'sell';
  intent: 'entry' | 'exit' | 'trim';
  regime?: EntryRegime;
  limitPrice: number;
  placedAtMs: number;
  repriceCount: number;
  urgent: boolean;
  metaDraft?: Omit<PositionMeta, 'openedAtMs' | 'peakPrice' | 'breakevenArmed'>;
}

export interface RuntimeState {
  version: number;
  commit8: string;
  seq: number;
  totalOrdersSubmitted: number;
  totalTaggedOrders: number;
  knownFillIds: string[];
  positions: Record<string, PositionMeta>;
  pendingOrders: Record<string, PendingOrderTracker>;
  cooldowns: Record<string, number>;
  splits: Record<string, SplitTracker>;
  lastTickMs: number;
}
