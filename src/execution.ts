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

  /**
   * Cancels stale unfilled strategy limit orders (never touches the far-below-touch mf1: bind order).
   */
  async reconcileOpenOrders(
    state: RuntimeState,
    openOrders: PredictedOrder[],
    nowMs: number,
  ): Promise<void> {
    const openById = new Map(openOrders.map((o) => [o.id, o]));

    for (const [orderId, tracker] of Object.entries(state.pendingOrders)) {
      if (!openById.has(orderId)) {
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
   * Computes a Kraken-depth-safe slice notional that fills cleanly without hitting volume_cap.
   */
  computeSafeSliceUsd(symbol: string, side: 'buy' | 'sell', snap: MicrostructureSnapshot): number {
    const spec = UNIVERSE_BY_SYMBOL.get(symbol);
    if (!spec) return 1_000;
    const bboDepthUsd = side === 'buy' ? snap.krakenAskNotional : snap.krakenBidNotional;
    const depthBound = bboDepthUsd > 300 ? bboDepthUsd * 0.65 : spec.maxSliceUsd * 0.5;
    return Math.max(600, Math.min(spec.maxSliceUsd, depthBound));
  }

  /**
   * Drives active positions smoothly toward targetWeights using Kraken-depth-safe sliced limit orders.
   * Returns true if all targets are reached within minResidualUsd.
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

      const sliceCap = this.computeSafeSliceUsd(symbol, 'buy', snap);
      const orderNotional = Math.min(deficit, sliceCap, remainingCash * 0.985);
      if (orderNotional < this.params.minResidualUsd) continue;

      // Marketable edge limit (ask + 3 ticks) guarantees immediate L2 fill without volume_cap reject
      const limitPx = snap.krakenAsk + 3 * spec.priceTick;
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
            placedAtMs: nowMs,
          };
        }
      } catch (err) {
        this.log.error(`SLICE BUY ${symbol} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    return allReached;
  }

  /**
   * Smoothly liquidates all open crypto positions via Kraken-depth-safe limit sell slices,
   * using exact full-precision pos.qty string on the final slice to avoid cash_only errors.
   * Returns true once all crypto positions are flat.
   */
  async stepFlattenAll(
    state: RuntimeState,
    livePositions: Map<string, PredictedPosition>,
    snapshots: Map<string, MicrostructureSnapshot>,
    urgent: boolean,
    reason: string,
    nowMs: number,
  ): Promise<boolean> {
    if (livePositions.size === 0) return true;

    for (const [symbol, pos] of livePositions.entries()) {
      const spec = UNIVERSE_BY_SYMBOL.get(symbol);
      const snap = snapshots.get(symbol);
      if (!spec || !snap || snap.krakenBid <= 0) continue;

      if (Object.values(state.pendingOrders).some((p) => p.symbol === symbol && p.side === 'sell')) {
        continue;
      }
      const lastSlice = state.lastSliceAtMs[symbol] ?? 0;
      if (!urgent && nowMs - lastSlice < this.params.sliceSpacingMs) continue;

      const fullQtyNum = Number(pos.qty);
      if (!(fullQtyNum > 0)) continue;
      const posNotional = fullQtyNum * snap.krakenBid;
      const sliceCap = this.computeSafeSliceUsd(symbol, 'sell', snap) * (urgent ? 1.35 : 1.0);

      let qtyStr: string;
      let isFinalSlice = false;
      if (posNotional <= sliceCap * 1.15 || fullQtyNum <= spec.minQty * 2) {
        qtyStr = pos.qty.trim();
        isFinalSlice = true;
      } else {
        const sliceQty = Math.min(fullQtyNum * 0.9, sliceCap / snap.krakenBid);
        qtyStr = formatQty(sliceQty, spec);
        if (Number(qtyStr) < spec.minQty) {
          qtyStr = pos.qty.trim();
          isFinalSlice = true;
        }
      }

      // Marketable limit below bid guarantees fast fill across L2 without volume_cap rejection
      const limitPx = urgent ? snap.krakenBid * 0.9975 : snap.krakenBid - spec.priceTick;
      const limitPriceStr = formatPrice(limitPx, spec);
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
        `SLICE SELL ${symbol} final=${isFinalSlice} qty=${qtyStr} (~$${(Number(qtyStr) * snap.krakenBid).toFixed(0)}) lim=${limitPriceStr} id=${clientOrderId} | ${reason}`,
      );

      state.lastSliceAtMs[symbol] = nowMs;
      if (this.dryRun) {
        state.totalOrdersSubmitted += 1;
        state.totalTaggedOrders += 1;
        continue;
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
            placedAtMs: nowMs,
          };
        }
      } catch (err) {
        if (err instanceof PredictedApiError && err.code === 'cash_only' && err.details?.max_qty) {
          this.log.warn(`cash_only on ${symbol}, max_qty=${String(err.details.max_qty)} — will resync next tick`);
        } else {
          this.log.error(`SLICE SELL ${symbol} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    return false;
  }
}
