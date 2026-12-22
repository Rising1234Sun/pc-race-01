import { formatPrice, formatQty, UNIVERSE_BY_SYMBOL } from './config.ts';
import type { StrategyParams } from './config.ts';
import { PredictedApiError, PredictedClient } from './predicted-client.ts';
import type { PlaceOrderParams } from './predicted-client.ts';
import type {
  MicrostructureSnapshot,
  PredictedOrder,
  PredictedPosition,
  RuntimeState,
} from './types.ts';

export interface ExecutionLogger {
  info(msg: string): void;
  warn(msg: string): void;
  error(msg: string): void;
}

export class ExecutionEngine {
  private readonly client: PredictedClient;
  private readonly params: StrategyParams;
  private readonly dryRun: boolean;
  private readonly log: ExecutionLogger;

  constructor(client: PredictedClient, params: StrategyParams, dryRun: boolean, log: ExecutionLogger) {
    this.client = client;
    this.params = params;
    this.dryRun = dryRun;
    this.log = log;
  }

  nextClientOrderId(state: RuntimeState): string {
    state.seq += 1;
    return `mf1.${state.commit8}.${state.seq}`;
  }

  private applySliceBackoff(state: RuntimeState, symbol: string, prevNotional: number, nowMs: number, reason: string): void {
    const spec = UNIVERSE_BY_SYMBOL.get(symbol);
    const cur = state.sliceCapOverrides[symbol]?.usd ?? spec?.maxSliceUsd ?? 1_500;
    const reduced = Math.max(350, Math.min(cur, prevNotional) * 0.55);
    state.sliceCapOverrides[symbol] = {
      usd: reduced,
      expiresAtMs: nowMs + 5 * 60_000,
    };
    this.log.warn(`SLICE BACKOFF ${symbol} -> $${reduced.toFixed(0)} for 5m (${reason})`);
  }

  /**
   * Cancels stale unfilled strategy limit orders and detects async volume_cap cancellations.
   * Never touches the far-below-touch mf1: bind order.
   */
  async reconcileOpenOrders(
    state: RuntimeState,
    openOrders: PredictedOrder[],
    nowMs: number,
  ): Promise<void> {
    const openById = new Map(openOrders.map((o) => [o.id, o]));

    for (const [orderId, tracker] of Object.entries(state.pendingOrders)) {
      if (!openById.has(orderId)) {
        // Check once if this recently disappeared order was asynchronously canceled for volume_cap
        if (!this.dryRun && nowMs - tracker.placedAtMs < 30_000) {
          try {
            const ord = await this.client.getOrder(orderId);
            if (
              (ord.status === 'canceled' || ord.status === 'rejected') &&
              Number(ord.filled_qty || '0') === 0
            ) {
              this.applySliceBackoff(
                state,
                tracker.symbol,
                tracker.notionalUsd,
                nowMs,
                `async_${ord.status}_${ord.reason ?? 'cap'}`,
              );
            }
          } catch {
            // ignore transient order lookup error
          }
        }
        delete state.pendingOrders[orderId];
        continue;
      }

      if (nowMs - tracker.placedAtMs >= this.params.limitTimeoutMs) {
        if (!this.dryRun) {
          try {
            await this.client.cancelOrder(orderId);
          } catch (err) {
            if (!(err instanceof PredictedApiError && (err.status === 404 || err.status === 409))) {
              this.log.warn(`Cancel ${orderId} warning: ${err instanceof Error ? err.message : String(err)}`);
            }
          }
        }
        delete state.pendingOrders[orderId];
      }
    }

    for (const ord of openOrders) {
      if (ord.client_order_id.startsWith('mf1:')) continue;
      if (!state.pendingOrders[ord.id]) {
        const ageMs = nowMs - Date.parse(ord.accepted_at);
        if (ageMs >= this.params.limitTimeoutMs && !this.dryRun) {
          try {
            await this.client.cancelOrder(ord.id);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  /**
   * Computes Kraken-depth-safe & size_cap/volume_cap-safe slice notional.
   */
  computeSafeSliceUsd(
    state: RuntimeState,
    symbol: string,
    side: 'buy' | 'sell',
    equity: number,
    snap: MicrostructureSnapshot,
    nowMs: number,
  ): number {
    const spec = UNIVERSE_BY_SYMBOL.get(symbol);
    const baseCap = spec?.maxSliceUsd ?? 1_000;
    const ov = state.sliceCapOverrides[symbol];
    const overrideCap = ov && nowMs < ov.expiresAtMs ? ov.usd : baseCap;
    const equityCap = equity * this.params.maxSingleOrderEquityFrac;
    const bboDepthUsd = side === 'buy' ? snap.krakenAskNotional : snap.krakenBidNotional;
    const depthBound = bboDepthUsd > 400 ? bboDepthUsd * 0.70 : overrideCap * 0.65;
    return Math.max(350, Math.min(baseCap, overrideCap, equityCap, Math.max(600, depthBound)));
  }

  /**
   * Executes one sell slice for a specific symbol (used for stop-outs, rotations, and final flatten).
   */
  async stepSellSymbol(
    state: RuntimeState,
    symbol: string,
    pos: PredictedPosition,
    equity: number,
    snap: MicrostructureSnapshot,
    urgent: boolean,
    reason: string,
    nowMs: number,
  ): Promise<void> {
    const spec = UNIVERSE_BY_SYMBOL.get(symbol);
    if (!spec || snap.krakenBid <= 0) return;

    if (Object.values(state.pendingOrders).some((p) => p.symbol === symbol && p.side === 'sell')) {
      return;
    }
    const lastSlice = state.lastSliceAtMs[symbol] ?? 0;
    if (!urgent && nowMs - lastSlice < this.params.sliceSpacingMs) return;

    const fullQtyNum = Number(pos.qty);
    if (!(fullQtyNum > 0)) return;
    const posNotional = fullQtyNum * snap.krakenBid;
    const sliceCap =
      this.computeSafeSliceUsd(state, symbol, 'sell', equity, snap, nowMs) * (urgent ? 1.25 : 1.0);
    const hardEquityCap = equity * 0.22; // strictly below 25% size_cap even on final slice
    const maxAllowedUsd = Math.min(sliceCap, hardEquityCap);

    let qtyStr: string;
    let isFinalSlice = false;
    if (posNotional <= maxAllowedUsd * 1.08 || fullQtyNum <= spec.minQty * 2) {
      qtyStr = pos.qty.trim();
      isFinalSlice = true;
    } else {
      const sliceQty = Math.min(fullQtyNum * 0.9, maxAllowedUsd / snap.krakenBid);
      qtyStr = formatQty(sliceQty, spec);
      if (Number(qtyStr) < spec.minQty) {
        qtyStr = pos.qty.trim();
        isFinalSlice = true;
      }
    }

    const limitPx = urgent ? snap.krakenBid * 0.996 : snap.krakenBid - 2 * spec.priceTick;
    const limitPriceStr = formatPrice(limitPx, spec);
    const estNotional = Number(qtyStr) * snap.krakenBid;
    const clientOrderId = this.nextClientOrderId(state);

    const req: PlaceOrderParams = {
      client_order_id: clientOrderId,
      symbol,
      asset_class: 'crypto',
      side: 'sell',
      type: 'limit',
      qty: qtyStr,
      limit_price: limitPriceStr,
      position_effect: 'close',
      time_in_force: 'gtc',
    };

    this.log.info(
      `SLICE SELL ${symbol} final=${isFinalSlice} qty=${qtyStr} (~$${estNotional.toFixed(0)}) lim=${limitPriceStr} id=${clientOrderId} | ${reason}`,
    );

    state.lastSliceAtMs[symbol] = nowMs;
    if (this.dryRun) {
      state.totalOrdersSubmitted += 1;
      state.totalTaggedOrders += 1;
      return;
    }

    try {
      const resp = await this.client.placeOrder(req);
      state.totalOrdersSubmitted += 1;
      state.totalTaggedOrders += 1;
      if (resp.order.status !== 'filled') {
        state.pendingOrders[resp.order.id] = {
          orderId: resp.order.id,
          clientOrderId,
          symbol,
          side: 'sell',
          limitPrice: Number(limitPriceStr),
          notionalUsd: estNotional,
          placedAtMs: nowMs,
        };
      }
    } catch (err) {
      if (err instanceof PredictedApiError && err.status === 422) {
        this.applySliceBackoff(state, symbol, estNotional, nowMs, `http422_${err.code}`);
      }
      this.log.error(`SLICE SELL ${symbol} failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Drives open positions smoothly toward targetWeights using marketable edge limit slices.
   */
  async stepTowardTargetWeights(
    state: RuntimeState,
    targetWeights: Record<string, number>,
    equity: number,
    cash: number,
    livePositions: Map<string, PredictedPosition>,
    snapshots: Map<string, MicrostructureSnapshot>,
    nowMs: number,
  ): Promise<boolean> {
    let remainingCash = cash;
    let allReached = true;

    for (const [symbol, weight] of Object.entries(targetWeights)) {
      if (!(weight > 0)) continue;
      const spec = UNIVERSE_BY_SYMBOL.get(symbol);
      const snap = snapshots.get(symbol);
      if (!spec || !snap || snap.stale || snap.krakenAsk <= 0) continue;

      const curPos = livePositions.get(symbol);
      const curNotional = curPos ? Number(curPos.qty) * snap.krakenMid : 0;
      const targetNotional = equity * weight;
      const deficit = targetNotional - curNotional;
      if (deficit <= this.params.minResidualUsd) continue;

      allReached = false;
      if (Object.values(state.pendingOrders).some((p) => p.symbol === symbol && p.side === 'buy')) {
        continue;
      }
      const lastSlice = state.lastSliceAtMs[symbol] ?? 0;
      if (nowMs - lastSlice < this.params.sliceSpacingMs) continue;

      const sliceCap = this.computeSafeSliceUsd(state, symbol, 'buy', equity, snap, nowMs);
      const orderNotional = Math.min(deficit, sliceCap, remainingCash * 0.985);
      if (orderNotional < this.params.minResidualUsd) continue;

      // Marketable limit (+20 bps or +4 ticks above ask) fills promptly across Kraken L2
      const limitPx = Math.max(snap.krakenAsk + 4 * spec.priceTick, snap.krakenAsk * 1.002);
      const limitPriceStr = formatPrice(limitPx, spec);
      const qtyStr = formatQty(orderNotional / Number(limitPriceStr), spec);
      if (Number(qtyStr) < spec.minQty) continue;

      const clientOrderId = this.nextClientOrderId(state);
      const req: PlaceOrderParams = {
        client_order_id: clientOrderId,
        symbol,
        asset_class: 'crypto',
        side: 'buy',
        type: 'limit',
        qty: qtyStr,
        limit_price: limitPriceStr,
        time_in_force: 'gtc',
      };

      this.log.info(
        `SLICE BUY ${symbol} qty=${qtyStr} (~$${orderNotional.toFixed(0)} / rem=$${deficit.toFixed(0)}) lim=${limitPriceStr} id=${clientOrderId}`,
      );

      state.lastSliceAtMs[symbol] = nowMs;
      if (this.dryRun) {
        state.totalOrdersSubmitted += 1;
        state.totalTaggedOrders += 1;
        remainingCash -= orderNotional;
        continue;
      }

      try {
        const resp = await this.client.placeOrder(req);
        state.totalOrdersSubmitted += 1;
        state.totalTaggedOrders += 1;
        remainingCash -= orderNotional;
        if (resp.order.status !== 'filled') {
          state.pendingOrders[resp.order.id] = {
            orderId: resp.order.id,
            clientOrderId,
            symbol,
            side: 'buy',
            limitPrice: Number(limitPriceStr),
            notionalUsd: orderNotional,
            placedAtMs: nowMs,
          };
        }
      } catch (err) {
        if (err instanceof PredictedApiError && err.status === 422) {
          this.applySliceBackoff(state, symbol, orderNotional, nowMs, `http422_${err.code}`);
        }
        this.log.error(`SLICE BUY ${symbol} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return allReached;
  }

  async stepFlattenAll(
    state: RuntimeState,
    livePositions: Map<string, PredictedPosition>,
    equity: number,
    snapshots: Map<string, MicrostructureSnapshot>,
    urgent: boolean,
    reason: string,
    nowMs: number,
  ): Promise<boolean> {
    if (livePositions.size === 0) return true;
    for (const [symbol, pos] of livePositions.entries()) {
      const snap = snapshots.get(symbol);
      if (!snap) continue;
      await this.stepSellSymbol(state, symbol, pos, equity, snap, urgent, reason, nowMs);
    }
    return false;
  }
}
