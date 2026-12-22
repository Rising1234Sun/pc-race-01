import { UNIVERSE, UNIVERSE_BY_SYMBOL } from './config.ts';
import type { BookLevel, Candle, MicrostructureSnapshot, SymbolSpec, TradeTick, VenueBook } from './types.ts';

interface SymbolLiveState {
  krakenBook: VenueBook | null;
  binanceBid: number;
  binanceBidSize: number;
  binanceAsk: number;
  binanceAskSize: number;
  binanceUpdatedMs: number;
  trades: TradeTick[]; // rolling 5-minute window of aggressive trades (Binance Futures preferred, Kraken fallback)
  candles5m: Candle[];
  candles15m: Candle[];
  price1mRing: Array<{ tsMs: number; price: number }>;
}

const MAX_CANDLES_5M = 360;
const MAX_CANDLES_15M = 200;
const MAX_TRADE_AGE_MS = 320_000;
const STALE_BOOK_MS = 25_000;

export class MarketFeed {
  private readonly states = new Map<string, SymbolLiveState>();
  private readonly krakenToSym = new Map<string, string>();
  private readonly binanceFutToSym = new Map<string, string>();
  private readonly binanceSpotToSym = new Map<string, string>();
  private krakenWs: WebSocket | null = null;
  private binanceWs: WebSocket | null = null;
  private binanceSpotWs: WebSocket | null = null;
  private running = false;
  private krakenRetryMs = 1_000;
  private binanceRetryMs = 1_000;
  private binanceSpotRetryMs = 1_000;
  private restRefreshTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    for (const spec of UNIVERSE) {
      this.states.set(spec.symbol, {
        krakenBook: null,
        binanceBid: 0,
        binanceBidSize: 0,
        binanceAsk: 0,
        binanceAskSize: 0,
        binanceUpdatedMs: 0,
        trades: [],
        candles5m: [],
        candles15m: [],
        price1mRing: [],
      });
      this.krakenToSym.set(spec.krakenWsSymbol, spec.symbol);
      if (spec.binanceFuturesSymbol) {
        this.binanceFutToSym.set(spec.binanceFuturesSymbol.toUpperCase(), spec.symbol);
      }
      if (spec.binanceSymbol) {
        this.binanceSpotToSym.set(spec.binanceSymbol.toUpperCase(), spec.symbol);
      }
    }
  }

  async warmup(): Promise<void> {
    // Seed 15m (150 bars = 37.5h) and 5m (180 bars = 15h) candles in polite batches of 3
    for (let i = 0; i < UNIVERSE.length; i += 3) {
      const batch = UNIVERSE.slice(i, i + 3);
      await Promise.all(batch.map((spec) => this.warmupSymbol(spec)));
    }
    await this.refreshKrakenTickerFallback();
  }

  private async warmupSymbol(spec: SymbolSpec): Promise<void> {
    const st = this.states.get(spec.symbol);
    if (!st) return;

    if (spec.binanceSymbol) {
      const [c5, c15] = await Promise.all([
        fetchBinanceKlines(spec.binanceSymbol, '5m', 180),
        fetchBinanceKlines(spec.binanceSymbol, '15m', 150),
      ]);
      if (c5.length > 0) st.candles5m = c5.slice(-MAX_CANDLES_5M);
      if (c15.length > 0) st.candles15m = c15.slice(-MAX_CANDLES_15M);
    }

    if (st.candles15m.length < 100) {
      const [k5, k15] = await Promise.all([
        fetchKrakenOhlc(spec.krakenRestPair, 5),
        fetchKrakenOhlc(spec.krakenRestPair, 15),
      ]);
      if (k5.length > 0) st.candles5m = k5.slice(-MAX_CANDLES_5M);
      if (k15.length > 0) st.candles15m = k15.slice(-MAX_CANDLES_15M);
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.connectKraken();
    this.connectBinanceFutures();
    this.connectBinanceSpotTrades();
    // Periodic Kraken REST BBO fallback refresh every 12s in case WS stalls
    this.restRefreshTimer = setInterval(() => {
      this.refreshKrakenTickerFallback().catch(() => {});
    }, 12_000);
  }

  stop(): void {
    this.running = false;
    if (this.restRefreshTimer) {
      clearInterval(this.restRefreshTimer);
      this.restRefreshTimer = null;
    }
    for (const sock of [this.krakenWs, this.binanceWs, this.binanceSpotWs]) {
      try {
        sock?.close();
      } catch {
        // ignore
      }
    }
    this.krakenWs = null;
    this.binanceWs = null;
    this.binanceSpotWs = null;
  }

  private connectKraken(): void {
    if (!this.running) return;
    const ws = new WebSocket('wss://ws.kraken.com/v2');
    this.krakenWs = ws;
    const symbols = UNIVERSE.map((s) => s.krakenWsSymbol);

    ws.onopen = () => {
      this.krakenRetryMs = 1_000;
      ws.send(JSON.stringify({
        method: 'subscribe',
        params: { channel: 'book', depth: 10, symbol: symbols, snapshot: true },
      }));
      ws.send(JSON.stringify({
        method: 'subscribe',
        params: { channel: 'trade', symbol: symbols, snapshot: false },
      }));
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          channel?: string;
          type?: string;
          data?: Array<Record<string, unknown>>;
        };
        if (!msg.channel || !Array.isArray(msg.data)) return;
        const nowMs = Date.now();
        if (msg.channel === 'book') {
          for (const item of msg.data) {
            const sym = this.krakenToSym.get(String(item.symbol ?? ''));
            if (!sym) continue;
            this.applyKrakenBook(sym, msg.type === 'snapshot', item, nowMs);
          }
        } else if (msg.channel === 'trade') {
          for (const item of msg.data) {
            const sym = this.krakenToSym.get(String(item.symbol ?? ''));
            if (!sym) continue;
            const px = Number(item.price ?? 0);
            const qty = Number(item.qty ?? 0);
            const side = String(item.side ?? '');
            if (px > 0 && qty > 0) {
              const isBuy = side === 'buy';
              this.onLiveTrade(sym, px, qty, isBuy, nowMs, false);
            }
          }
        }
      } catch {
        // ignore malformed frames
      }
    };

    ws.onclose = () => {
      if (!this.running) return;
      const wait = this.krakenRetryMs;
      this.krakenRetryMs = Math.min(20_000, this.krakenRetryMs * 2);
      setTimeout(() => this.connectKraken(), wait);
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // ignore
      }
    };
  }

  private applyKrakenBook(sym: string, isSnapshot: boolean, item: Record<string, unknown>, nowMs: number): void {
    const st = this.states.get(sym);
    if (!st) return;

    const existingBids = isSnapshot || !st.krakenBook ? new Map<number, number>() : new Map(st.krakenBook.bids.map((l) => [l.price, l.size]));
    const existingAsks = isSnapshot || !st.krakenBook ? new Map<number, number>() : new Map(st.krakenBook.asks.map((l) => [l.price, l.size]));

    const rawBids = Array.isArray(item.bids) ? (item.bids as Array<{ price: number; qty: number }>) : [];
    const rawAsks = Array.isArray(item.asks) ? (item.asks as Array<{ price: number; qty: number }>) : [];

    for (const b of rawBids) {
      const p = Number(b.price);
      const q = Number(b.qty);
      if (q <= 0) existingBids.delete(p);
      else existingBids.set(p, q);
    }
    for (const a of rawAsks) {
      const p = Number(a.price);
      const q = Number(a.qty);
      if (q <= 0) existingAsks.delete(p);
      else existingAsks.set(p, q);
    }

    const bids: BookLevel[] = [...existingBids.entries()]
      .sort((a, b) => b[0] - a[0])
      .slice(0, 10)
      .map(([price, size]) => ({ price, size }));
    const asks: BookLevel[] = [...existingAsks.entries()]
      .sort((a, b) => a[0] - b[0])
      .slice(0, 10)
      .map(([price, size]) => ({ price, size }));

    if (bids.length === 0 || asks.length === 0) return;
    if (bids[0].price >= asks[0].price) return;

    st.krakenBook = {
      bid: bids[0].price,
      bidSize: bids[0].size,
      ask: asks[0].price,
      askSize: asks[0].size,
      bids,
      asks,
      updatedAtMs: nowMs,
    };

    const mid = 0.5 * (bids[0].price + asks[0].price);
    this.recordPricePoint(st, mid, nowMs);
  }

  private connectBinanceFutures(): void {
    if (!this.running) return;
    const streams: string[] = [];
    for (const spec of UNIVERSE) {
      if (!spec.binanceFuturesSymbol) continue;
      streams.push(`${spec.binanceFuturesSymbol.toLowerCase()}@bookTicker`);
    }
    if (streams.length === 0) return;

    const url = `wss://fstream.binance.com/stream?streams=${streams.join('/')}`;
    const ws = new WebSocket(url);
    this.binanceWs = ws;

    ws.onopen = () => {
      this.binanceRetryMs = 1_000;
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as {
          stream?: string;
          data?: Record<string, unknown>;
        };
        const d = parsed.data;
        if (!d || d.e !== 'bookTicker') return;
        const binSym = String(d.s ?? '').toUpperCase();
        const sym = this.binanceFutToSym.get(binSym);
        if (!sym) return;
        const st = this.states.get(sym);
        if (!st) return;
        const b = Number(d.b ?? 0);
        const B = Number(d.B ?? 0);
        const a = Number(d.a ?? 0);
        const A = Number(d.A ?? 0);
        if (b > 0 && a > b) {
          st.binanceBid = b;
          st.binanceBidSize = B;
          st.binanceAsk = a;
          st.binanceAskSize = A;
          st.binanceUpdatedMs = Date.now();
        }
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      if (!this.running) return;
      const wait = this.binanceRetryMs;
      this.binanceRetryMs = Math.min(20_000, this.binanceRetryMs * 2);
      setTimeout(() => this.connectBinanceFutures(), wait);
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // ignore
      }
    };
  }

  private connectBinanceSpotTrades(): void {
    if (!this.running) return;
    const streams: string[] = [];
    for (const spec of UNIVERSE) {
      if (!spec.binanceSymbol) continue;
      streams.push(`${spec.binanceSymbol.toLowerCase()}@aggTrade`);
    }
    if (streams.length === 0) return;

    const url = `wss://stream.binance.com:9443/stream?streams=${streams.join('/')}`;
    const ws = new WebSocket(url);
    this.binanceSpotWs = ws;

    ws.onopen = () => {
      this.binanceSpotRetryMs = 1_000;
    };

    ws.onmessage = (event) => {
      try {
        const parsed = JSON.parse(String(event.data)) as {
          data?: Record<string, unknown>;
        };
        const d = parsed.data;
        if (!d || d.e !== 'aggTrade') return;
        const binSym = String(d.s ?? '').toUpperCase();
        const sym = this.binanceSpotToSym.get(binSym);
        if (!sym) return;
        const px = Number(d.p ?? 0);
        const qty = Number(d.q ?? 0);
        const isBuyerMaker = Boolean(d.m);
        if (px > 0 && qty > 0) {
          this.onLiveTrade(sym, px, qty, !isBuyerMaker, Date.now(), true);
        }
      } catch {
        // ignore
      }
    };

    ws.onclose = () => {
      if (!this.running) return;
      const wait = this.binanceSpotRetryMs;
      this.binanceSpotRetryMs = Math.min(20_000, this.binanceSpotRetryMs * 2);
      setTimeout(() => this.connectBinanceSpotTrades(), wait);
    };

    ws.onerror = () => {
      try {
        ws.close();
      } catch {
        // ignore
      }
    };
  }

  private onLiveTrade(
    sym: string,
    price: number,
    qty: number,
    isAggressiveBuy: boolean,
    nowMs: number,
    fromBinance: boolean,
  ): void {
    const st = this.states.get(sym);
    if (!st) return;

    // Record trade into OFI buffer (prefer Binance Spot aggTrade when configured; Kraken covers HYPE & fallback)
    const spec = UNIVERSE_BY_SYMBOL.get(sym);
    const useForOfi = fromBinance || !spec?.binanceSymbol;
    if (useForOfi) {
      st.trades.push({
        tsMs: nowMs,
        price,
        notionalUsd: price * qty,
        isBuyerMaker: !isAggressiveBuy,
      });
      // Trim old trades lazily
      if (st.trades.length > 4000 || (st.trades.length > 0 && nowMs - st.trades[0].tsMs > MAX_TRADE_AGE_MS)) {
        const cutoff = nowMs - MAX_TRADE_AGE_MS;
        let idx = 0;
        while (idx < st.trades.length && st.trades[idx].tsMs < cutoff) idx++;
        if (idx > 0) st.trades.splice(0, idx);
      }
    }

    // Update live 5m and 15m candles using Kraken prints (or Binance when Kraken book absent)
    if (!fromBinance) {
      updateCandleList(st.candles5m, 300, MAX_CANDLES_5M, nowMs, price, qty, isAggressiveBuy);
      updateCandleList(st.candles15m, 900, MAX_CANDLES_15M, nowMs, price, qty, isAggressiveBuy);
    } else if (st.krakenBook) {
      const kMid = 0.5 * (st.krakenBook.bid + st.krakenBook.ask);
      updateCandleList(st.candles5m, 300, MAX_CANDLES_5M, nowMs, kMid, qty * 0.05, isAggressiveBuy);
      updateCandleList(st.candles15m, 900, MAX_CANDLES_15M, nowMs, kMid, qty * 0.05, isAggressiveBuy);
    }
  }

  private recordPricePoint(st: SymbolLiveState, mid: number, nowMs: number): void {
    const last = st.price1mRing[st.price1mRing.length - 1];
    if (!last || nowMs - last.tsMs >= 2_000) {
      st.price1mRing.push({ tsMs: nowMs, price: mid });
      const cutoff = nowMs - 120_000;
      while (st.price1mRing.length > 0 && st.price1mRing[0].tsMs < cutoff) {
        st.price1mRing.shift();
      }
    }
  }

  private async refreshKrakenTickerFallback(): Promise<void> {
    const nowMs = Date.now();
    const staleSpecs = UNIVERSE.filter((spec) => {
      const st = this.states.get(spec.symbol);
      return !st?.krakenBook || nowMs - st.krakenBook.updatedAtMs > 10_000;
    });
    if (staleSpecs.length === 0) return;

    const pairs = staleSpecs.map((s) => s.krakenRestPair).join(',');
    try {
      const res = await fetch(`https://api.kraken.com/0/public/Ticker?pair=${pairs}`, {
        headers: { 'User-Agent': 'meridian-digital/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return;
      const body = (await res.json()) as { result?: Record<string, { a?: string[]; b?: string[] }> };
      const result = body.result ?? {};
      for (const spec of staleSpecs) {
        const entry = result[spec.krakenRestPair];
        if (!entry?.a || !entry?.b) continue;
        const ask = Number(entry.a[0]);
        const askSize = Number(entry.a[2] ?? entry.a[1] ?? 0);
        const bid = Number(entry.b[0]);
        const bidSize = Number(entry.b[2] ?? entry.b[1] ?? 0);
        if (bid > 0 && ask > bid) {
          const st = this.states.get(spec.symbol);
          if (!st) continue;
          st.krakenBook = {
            bid,
            bidSize: Math.max(0.0001, bidSize),
            ask,
            askSize: Math.max(0.0001, askSize),
            bids: [{ price: bid, size: Math.max(0.0001, bidSize) }],
            asks: [{ price: ask, size: Math.max(0.0001, askSize) }],
            updatedAtMs: nowMs,
          };
          this.recordPricePoint(st, 0.5 * (bid + ask), nowMs);
        }
      }
    } catch {
      // ignore transient fallback errors
    }
  }

  getAllSnapshots(nowMs = Date.now()): Map<string, MicrostructureSnapshot> {
    // First compute median USDT-USD basis from BTC & ETH to neutralize stablecoin premium
    const pegBases: number[] = [];
    for (const anchor of ['BTC-USD', 'ETH-USD']) {
      const st = this.states.get(anchor);
      if (st?.krakenBook && st.binanceBid > 0 && nowMs - st.binanceUpdatedMs < STALE_BOOK_MS) {
        const kMid = 0.5 * (st.krakenBook.bid + st.krakenBook.ask);
        const bMid = 0.5 * (st.binanceBid + st.binanceAsk);
        if (kMid > 0 && bMid > 0) {
          pegBases.push(((bMid - kMid) / kMid) * 10_000);
        }
      }
    }
    const medianPegBps = pegBases.length > 0
      ? pegBases.reduce((a, b) => a + b, 0) / pegBases.length
      : 0;

    // Precompute BTC 4h return for cross-sectional relative strength
    const btcSt = this.states.get('BTC-USD');
    const btcPrice = btcSt?.krakenBook ? 0.5 * (btcSt.krakenBook.bid + btcSt.krakenBook.ask) : 0;
    const btcRet4h = btcSt ? computeHorizonReturn(btcSt.candles15m, btcPrice, 16) : 0;

    const out = new Map<string, MicrostructureSnapshot>();
    for (const spec of UNIVERSE) {
      const snap = this.buildSnapshot(spec.symbol, nowMs, medianPegBps, btcRet4h);
      if (snap) out.set(spec.symbol, snap);
    }
    return out;
  }

  getCandles15m(symbol: string): readonly Candle[] {
    return this.states.get(symbol)?.candles15m ?? [];
  }

  private buildSnapshot(
    symbol: string,
    nowMs: number,
    medianPegBps: number,
    btcRet4h: number,
  ): MicrostructureSnapshot | null {
    const st = this.states.get(symbol);
    if (!st || !st.krakenBook) return null;

    const book = st.krakenBook;
    const mid = 0.5 * (book.bid + book.ask);
    const spreadBps = ((book.ask - book.bid) / mid) * 10_000;
    const stale = nowMs - book.updatedAtMs > STALE_BOOK_MS;

    // Top-5 weighted Kraken depth imbalance
    let bidNotionalTop5 = 0;
    let askNotionalTop5 = 0;
    for (let i = 0; i < Math.min(5, book.bids.length); i++) {
      bidNotionalTop5 += book.bids[i].price * book.bids[i].size / (1 + i * 0.4);
    }
    for (let i = 0; i < Math.min(5, book.asks.length); i++) {
      askNotionalTop5 += book.asks[i].price * book.asks[i].size / (1 + i * 0.4);
    }
    const krakenDepthImbalance =
      bidNotionalTop5 + askNotionalTop5 > 0
        ? (bidNotionalTop5 - askNotionalTop5) / (bidNotionalTop5 + askNotionalTop5)
        : 0;

    const binanceFresh = st.binanceBid > 0 && nowMs - st.binanceUpdatedMs < STALE_BOOK_MS;
    const binanceMid = binanceFresh ? 0.5 * (st.binanceBid + st.binanceAsk) : null;
    const binanceBidImbalance = binanceFresh && st.binanceBidSize + st.binanceAskSize > 0
      ? (st.binanceBidSize - st.binanceAskSize) / (st.binanceBidSize + st.binanceAskSize)
      : 0;
    const crossVenueLeadBps = binanceMid !== null
      ? ((binanceMid - mid) / mid) * 10_000 - medianPegBps
      : 0;

    const { ofi: ofi15s } = computeOfi(st.trades, nowMs - 15_000);
    const { ofi: rawOfi60s, totalUsd: recentFlowUsd60s } = computeOfi(st.trades, nowMs - 60_000);
    const { ofi: ofi300s } = computeOfi(st.trades, nowMs - 300_000);
    // Blend trade OFI with live Futures/Kraken L2 imbalance when trade buffer is sparse (e.g. startup or quiet alt)
    const ofi60s = recentFlowUsd60s >= 2_500 ? rawOfi60s : 0.5 * rawOfi60s + 0.3 * binanceBidImbalance + 0.2 * krakenDepthImbalance;

    // 1-minute return from ring buffer
    let ret1m = 0;
    const target1mTs = nowMs - 60_000;
    for (const pt of st.price1mRing) {
      if (pt.tsMs >= target1mTs) {
        ret1m = (mid - pt.price) / pt.price;
        break;
      }
    }

    const c5 = st.candles5m;
    const c15 = st.candles15m;
    const closes5 = c5.map((c) => c.close);
    const closes15 = c15.map((c) => c.close);
    if (closes5.length > 0) closes5[closes5.length - 1] = mid;
    if (closes15.length > 0) closes15[closes15.length - 1] = mid;

    const ret5m = computeHorizonReturn(c5, mid, 1);
    const ret15m = computeHorizonReturn(c15, mid, 1);
    const ret1h = computeHorizonReturn(c15, mid, 4);
    const ret4h = computeHorizonReturn(c15, mid, 16);
    const ret12h = computeHorizonReturn(c15, mid, 48);

    const emaFast5m = computeEma(closes5, 6, mid);
    const emaMid5m = computeEma(closes5, 18, mid);
    const emaSlow5m = computeEma(closes5, 48, mid);
    const emaFast15m = computeEma(closes15, 16, mid);
    const emaSlow15m = computeEma(closes15, 48, mid);

    const atrPct5m = computeAtrPct(c5, 14, 0.003);
    const atrPct15m = computeAtrPct(c15, 16, 0.005);
    const efficiencyRatio15m = computeEfficiencyRatio(closes15, 12);
    const { vwap: vwap4h, zScore: vwapZScore } = computeVwapZ(c15.slice(-16), mid);
    const rsi14_5m = computeRsi(closes5, 14);

    return {
      symbol,
      tsMs: nowMs,
      krakenBid: book.bid,
      krakenAsk: book.ask,
      krakenMid: mid,
      krakenSpreadBps: spreadBps,
      krakenBidNotional: book.bid * book.bidSize,
      krakenAskNotional: book.ask * book.askSize,
      krakenDepthImbalance,
      binanceMid,
      binanceBidImbalance,
      crossVenueLeadBps,
      ofi15s,
      ofi60s,
      ofi300s,
      recentFlowUsd60s,
      ret1m,
      ret5m,
      ret15m,
      ret1h,
      ret4h,
      ret12h,
      emaFast5m,
      emaMid5m,
      emaSlow5m,
      emaFast15m,
      emaSlow15m,
      atrPct5m,
      atrPct15m,
      efficiencyRatio15m,
      vwap4h,
      vwapZScore,
      rsi14_5m,
      relStrengthVsBtc4h: ret4h - btcRet4h,
      stale,
    };
  }
}

function updateCandleList(
  list: Candle[],
  intervalSec: number,
  maxLen: number,
  nowMs: number,
  price: number,
  qty: number,
  isAggressiveBuy: boolean,
): void {
  const bucket = Math.floor(nowMs / 1000 / intervalSec) * intervalSec;
  const last = list[list.length - 1];
  if (!last || bucket > last.openTimeSec) {
    list.push({
      openTimeSec: bucket,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: qty,
      takerBuyVolume: isAggressiveBuy ? qty : 0,
    });
    if (list.length > maxLen) list.shift();
  } else {
    last.high = Math.max(last.high, price);
    last.low = Math.min(last.low, price);
    last.close = price;
    last.volume += qty;
    if (isAggressiveBuy) last.takerBuyVolume += qty;
  }
}

function computeOfi(trades: TradeTick[], cutoffMs: number): { ofi: number; totalUsd: number } {
  let buyUsd = 0;
  let sellUsd = 0;
  for (let i = trades.length - 1; i >= 0; i--) {
    const t = trades[i];
    if (t.tsMs < cutoffMs) break;
    if (t.isBuyerMaker) sellUsd += t.notionalUsd;
    else buyUsd += t.notionalUsd;
  }
  const totalUsd = buyUsd + sellUsd;
  return {
    ofi: totalUsd > 0 ? (buyUsd - sellUsd) / totalUsd : 0,
    totalUsd,
  };
}

export function computeHorizonReturn(candles: readonly Candle[], currentPrice: number, barsBack: number): number {
  if (candles.length <= barsBack || currentPrice <= 0) return 0;
  const ref = candles[candles.length - 1 - barsBack].close;
  return ref > 0 ? (currentPrice - ref) / ref : 0;
}

export function computeEma(values: readonly number[], period: number, fallback: number): number {
  if (values.length === 0) return fallback;
  const alpha = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = alpha * values[i] + (1 - alpha) * ema;
  }
  return ema;
}

export function computeAtrPct(candles: readonly Candle[], period: number, fallback: number): number {
  if (candles.length < period + 1) return fallback;
  let sum = 0;
  const start = candles.length - period;
  for (let i = start; i < candles.length; i++) {
    const cur = candles[i];
    const prevClose = candles[i - 1].close;
    const tr = Math.max(cur.high - cur.low, Math.abs(cur.high - prevClose), Math.abs(cur.low - prevClose));
    sum += cur.close > 0 ? tr / cur.close : 0;
  }
  return Math.max(0.0025, sum / period);
}

export function computeEfficiencyRatio(closes: readonly number[], window: number): number {
  if (closes.length <= window) return 0;
  const end = closes.length - 1;
  const start = end - window;
  const net = Math.abs(closes[end] - closes[start]);
  let path = 0;
  for (let i = start + 1; i <= end; i++) {
    path += Math.abs(closes[i] - closes[i - 1]);
  }
  return path > 0 ? net / path : 0;
}

export function computeVwapZ(candles: readonly Candle[], currentPrice: number): { vwap: number; zScore: number } {
  if (candles.length === 0) return { vwap: currentPrice, zScore: 0 };
  let pv = 0;
  let vol = 0;
  for (const c of candles) {
    const tp = (c.high + c.low + c.close) / 3;
    pv += tp * c.volume;
    vol += c.volume;
  }
  const vwap = vol > 0 ? pv / vol : currentPrice;
  let varSum = 0;
  for (const c of candles) {
    const diff = c.close - vwap;
    varSum += diff * diff;
  }
  const sd = Math.max(Math.sqrt(varSum / candles.length), currentPrice * 0.0025);
  return { vwap, zScore: (currentPrice - vwap) / sd };
}

export function computeRsi(closes: readonly number[], period: number): number {
  if (closes.length <= period) return 50;
  let gain = 0;
  let loss = 0;
  const start = closes.length - period;
  for (let i = start; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gain += d;
    else loss += -d;
  }
  const avgGain = gain / period;
  const avgLoss = loss / period;
  if (avgLoss === 0) return 100;
  return 100 - 100 / (1 + avgGain / avgLoss);
}

async function fetchBinanceKlines(symbol: string, interval: string, limit: number): Promise<Candle[]> {
  const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'meridian-digital/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = (await res.json()) as Array<Array<string | number>>;
      return rows.map((r) => ({
        openTimeSec: Math.floor(Number(r[0]) / 1000),
        open: Number(r[1]),
        high: Number(r[2]),
        low: Number(r[3]),
        close: Number(r[4]),
        volume: Number(r[5]),
        takerBuyVolume: Number(r[9]),
      }));
    } catch {
      if (attempt < 3) await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  return [];
}

async function fetchKrakenOhlc(pair: string, intervalMinutes: number): Promise<Candle[]> {
  const url = `https://api.kraken.com/0/public/OHLC?pair=${pair}&interval=${intervalMinutes}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'meridian-digital/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { result?: Record<string, Array<Array<string | number>>> };
      const key = Object.keys(body.result ?? {}).find((k) => k !== 'last');
      if (!key) return [];
      return (body.result?.[key] ?? []).map((c) => {
        const vol = Number(c[6]);
        return {
          openTimeSec: Number(c[0]),
          open: Number(c[1]),
          high: Number(c[2]),
          low: Number(c[3]),
          close: Number(c[4]),
          volume: vol,
          takerBuyVolume: vol * 0.5,
        };
      });
    } catch {
      if (attempt < 3) await new Promise((r) => setTimeout(r, 600 * attempt));
    }
  }
  return [];
}
