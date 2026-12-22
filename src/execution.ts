import { formatPrice, formatQty, UNIVERSE_BY_SYMBOL } from './config.ts';
import type { StrategyParams } from './config.ts';
import { PredictedApiError, PredictedClient } from './predicted-client.ts';
import type { PlaceOrderParams } from './predicted-client.ts';
import type {
  EntryRegime,
  MicrostructureSnapshot,
  PendingOrderTracker,
  PositionMeta,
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
   * Reconcile open orders on predicted.gg with local pending trackers.
   * Cancels stale unfilled limits after limitTimeoutMs, optionally repricing up to maxLimitReprices.
   */
  async reconcileOpenOrders(
    state: RuntimeState,
    openOrders: PredictedOrder[],
    snapshots: Map<string, MicrostructureSnapshot>,
    nowMs: number,
  ): Promise<void> {
    const openById = new Map(openOrders.map((o) => [o.id, o]));

    // Remove local pending entries that are no longer open (filled, cancelled, or rejected)
    for (const [orderId, tracker] of Object.entries(state.pendingOrders)) {
      if (!openById.has(orderId)) {
        delete state.pendingOrders[orderId];
        continue;
      }

      const ageMs = nowMs - tracker.placedAtMs;
      const snap = snapshots.get(tracker.symbol);
      const spec = UNIVERSE_BY_SYMBOL.get(tracker.symbol);
      if (!snap || !spec) continue;

      const driftBps =
        tracker.side === 'buy'
          ? ((snap.krakenBid - tracker.limitPrice) / tracker.limitPrice) * 10_000
          : ((tracker.limitPrice - snap.krakenAsk) / tracker.limitPrice) * 10_000;

      const timedOut = ageMs >= this.params.limitTimeoutMs;
      const driftedFar = ageMs >= 12_000 && driftBps > 8.0;

      if (timedOut || driftedFar) {
        this.log.info(
          `Cancelling resting ${tracker.side} limit ${tracker.symbol} id=${orderId} age=${Math.round(ageMs / 1000)}s drift=${driftBps.toFixed(1)}bp`,
        );
        if (!this.dryRun) {
          try {
            await this.client.cancelOrder(orderId);
          } catch (err) {
            if (err instanceof PredictedApiError && (err.status === 404 || err.status === 409)) {
              delete state.pendingOrders[orderId];
              continue;
            }
            this.log.warn(`Cancel error ${orderId}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }
        delete state.pendingOrders[orderId];
      }
    }

    // Track any stray open strategy orders (ignoring the far-below-touch mf1: bind order!)
    for (const ord of openOrders) {
      if (ord.client_order_id.startsWith('mf1:')) continue;
      if (!state.pendingOrders[ord.id]) {
        const ageMs = nowMs - Date.parse(ord.accepted_at);
        if (ageMs > this.params.limitTimeoutMs * 2 && !this.dryRun) {
          this.log.warn(`Cleaning up stale orphaned order ${ord.id} (${ord.symbol} ${ord.side})`);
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
   * Sync local PositionMeta against authoritative predicted.gg /v1/positions.
   */
  reconcilePositions(
    state: RuntimeState,
    livePositions: PredictedPosition[],
    snapshots: Map<string, MicrostructureSnapshot>,
    nowMs: number,
  ): Map<string, PredictedPosition> {
    const liveMap = new Map<string, PredictedPosition>();
    for (const p of livePositions) {
      if (p.asset_class !== 'crypto') continue;
      if (Number(p.qty) > 0) {
        liveMap.set(p.symbol, p);
      }
    }

    // Add metadata for any live position filled while pending or across restart
    for (const [symbol, pos] of liveMap.entries()) {
      const snap = snapshots.get(symbol);
      const entryPx = Number(pos.avg_entry_price || pos.mark_price || snap?.krakenMid || 0);
      if (!state.positions[symbol]) {
        // Recover regime from matching pending tracker if available
        const matchingPending = Object.values(state.pendingOrders).find(
          (p) => p.symbol === symbol && p.side === 'buy',
        );
        const draft = matchingPending?.metaDraft;
        state.positions[symbol] = {
          symbol,
          regime: draft?.regime ?? 'trend',
          openedAtMs: nowMs,
          entryPrice: entryPx > 0 ? entryPx : (snap?.krakenMid ?? 0),
          peakPrice: Math.max(entryPx, snap?.krakenMid ?? entryPx),
          stopPct: draft?.stopPct ?? 0.014,
          targetPct: draft?.targetPct ?? 0.032,
          trailAtrMult: draft?.trailAtrMult ?? 2.0,
          breakevenArmed: false,
          trimmed: false,
        };
      } else {
        const meta = state.positions[symbol];
        if (entryPx > 0 && meta.entryPrice <= 0) meta.entryPrice = entryPx;
        if (snap && snap.krakenMid > meta.peakPrice) {
          meta.peakPrice = snap.krakenMid;
        }
        const curRet = meta.entryPrice > 0 && snap ? (snap.krakenBid - meta.entryPrice) / meta.entryPrice : 0;
        if (curRet >= this.params.breakevenArmTrigger) {
          meta.breakevenArmed = true;
        }
      }
    }

    // Remove closed positions
    for (const symbol of Object.keys(state.positions)) {
      if (!liveMap.has(symbol)) {
        delete state.positions[symbol];
      }
    }
    return liveMap;
  }

  /**
   * Place a maker-first passive limit buy at Kraken best bid (or 1 tick above bid if spread >= 3 ticks).
   * Using limit orders avoids volume_cap rejections and captures spread on entry.
   */
  async submitBuyEntry(
    state: RuntimeState,
    symbol: string,
    notionalUsd: number,
    snap: MicrostructureSnapshot,
    regime: EntryRegime,
    stopPct: number,
    targetPct: number,
    trailAtrMult: number,
    reason: string,
    nowMs: number,
  ): Promise<boolean> {
    const spec = UNIVERSE_BY_SYMBOL.get(symbol);
    if (!spec) return false;

    // Skip if already an active pending order for this symbol
    if (Object.values(state.pendingOrders).some((p) => p.symbol === symbol)) {
      return false;
    }

    // Passive-aggressive limit pricing:
    // For tiny activity fills or very strong immediate OFI, cross ask by 1 tick for instant clean fill;
    // Otherwise rest at bid (or bid+1 tick when spread > 2 ticks) to avoid paying spread.
    const spreadTicks = Math.round((snap.krakenAsk - snap.krakenBid) / spec.priceTick);
    let targetPrice = snap.krakenBid;
    if (regime === 'activity') {
      targetPrice = snap.krakenAsk + spec.priceTick;
    } else if (snap.ofi60s >= 0.35 && snap.crossVenueLeadBps >= 2.0) {
      // Strong positive lead-lag burst: use marketable limit at ask + 2 ticks to guarantee fill before breakout runs away
      targetPrice = snap.krakenAsk + 2 * spec.priceTick;
    } else if (spreadTicks >= 3) {
      targetPrice = snap.krakenBid + spec.priceTick;
    }

    const limitPriceStr = formatPrice(targetPrice, spec);
    const limitPriceNum = Number(limitPriceStr);
    const rawQty = notionalUsd / limitPriceNum;
    const qtyStr = formatQty(rawQty, spec);
    if (Number(qtyStr) < spec.minQty) return false;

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
      `ENTRY BUY ${symbol} regime=${regime} qty=${qtyStr} (~$${notionalUsd.toFixed(0)}) lim=${limitPriceStr} (bid=${snap.krakenBid} ask=${snap.krakenAsk}) id=${clientOrderId} | ${reason}`,
    );

    if (this.dryRun) {
      state.positions[symbol] = {
        symbol,
        regime,
        openedAtMs: nowMs,
        entryPrice: limitPriceNum,
        peakPrice: limitPriceNum,
        stopPct,
        targetPct,
        trailAtrMult,
        breakevenArmed: false,
        trimmed: false,
      };
      state.totalOrdersSubmitted += 1;
      state.totalTaggedOrders += 1;
      return true;
    }

    try {
      const resp = await this.client.placeOrder(req);
      state.totalOrdersSubmitted += 1;
      state.totalTaggedOrders += 1;
      const orderId = resp.order.id;
      const draft = { symbol, regime, entryPrice: limitPriceNum, stopPct, targetPct, trailAtrMult, trimmed: false };

      if (resp.order.status === 'filled') {
        const fillPx = Number(resp.order.avg_fill_price || limitPriceNum);
        state.positions[symbol] = {
          symbol,
          regime,
          openedAtMs: nowMs,
          entryPrice: fillPx,
          peakPrice: fillPx,
          stopPct,
          targetPct,
          trailAtrMult,
          breakevenArmed: false,
          trimmed: false,
          lastOrderId: orderId,
        };
      } else {
        state.pendingOrders[orderId] = {
          orderId,
          clientOrderId,
          symbol,
          side: 'buy',
          intent: 'entry',
          regime,
          limitPrice: limitPriceNum,
          placedAtMs: nowMs,
          repriceCount: 0,
          urgent: false,
          metaDraft: draft,
        };
      }
      return true;
    } catch (err) {
      this.log.error(`BUY ${symbol} failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  /**
   * Submit a sell exit or partial trim using exact position qty string on full close
   * to prevent cash_only rounding errors, and limit pricing to prevent volume_cap rejections.
   */
  async submitSellExit(
    state: RuntimeState,
    pos: PredictedPosition,
    snap: MicrostructureSnapshot,
    trimFraction: number,
    urgent: boolean,
    reason: string,
    nowMs: number,
  ): Promise<boolean> {
    const symbol = pos.symbol;
    const spec = UNIVERSE_BY_SYMBOL.get(symbol);
    if (!spec) return false;

    // Avoid overlapping sells on same symbol
    if (Object.values(state.pendingOrders).some((p) => p.symbol === symbol && p.side === 'sell')) {
      return false;
    }

    const isFullClose = trimFraction >= 0.999;
    let qtyStr: string;
    if (isFullClose) {
      // Exact full-precision qty from /v1/positions prevents cash_only rejections
      qtyStr = pos.qty.trim();
    } else {
      const partialQty = Number(pos.qty) * trimFraction;
      if (partialQty < spec.minQty) {
        qtyStr = pos.qty.trim();
      } else {
        qtyStr = formatQty(partialQty, spec);
      }
    }
    if (!(Number(qtyStr) > 0)) return false;

    // Urgent stops/flushes use a marketable limit slightly below bid (fills across L2 without volume_cap reject);
    // Passive profit takes rest at best ask (or bid if tight spread)
    const spreadTicks = Math.round((snap.krakenAsk - snap.krakenBid) / spec.priceTick);
    let targetPrice: number;
    if (urgent) {
      targetPrice = snap.krakenBid * 0.9975;
    } else if (spreadTicks >= 3) {
      targetPrice = snap.krakenAsk - spec.priceTick;
    } else {
      targetPrice = snap.krakenBid;
    }

    const limitPriceStr = formatPrice(targetPrice, spec);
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
      `EXIT SELL ${symbol} full=${isFullClose} urgent=${urgent} qty=${qtyStr} lim=${limitPriceStr} (bid=${snap.krakenBid}) id=${clientOrderId} | ${reason}`,
    );

    if (this.dryRun) {
      if (isFullClose) {
        delete state.positions[symbol];
      } else if (state.positions[symbol]) {
        state.positions[symbol].trimmed = true;
        state.positions[symbol].breakevenArmed = true;
      }
      state.totalOrdersSubmitted += 1;
      state.totalTaggedOrders += 1;
      return true;
    }

    try {
      const resp = await this.client.placeOrder(req);
      state.totalOrdersSubmitted += 1;
      state.totalTaggedOrders += 1;
      const orderId = resp.order.id;

      if (!isFullClose && state.positions[symbol]) {
        state.positions[symbol].trimmed = true;
        state.positions[symbol].breakevenArmed = true;
      }
      if (resp.order.status !== 'filled') {
        state.pendingOrders[orderId] = {
          orderId,
          clientOrderId,
          symbol,
          side: 'sell',
          intent: isFullClose ? 'exit' : 'trim',
          limitPrice: Number(limitPriceStr),
          placedAtMs: nowMs,
          repriceCount: 0,
          urgent,
        };
      } else if (isFullClose) {
        delete state.positions[symbol];
      }

      const isStop = reason.includes('stop') || reason.includes('ratchet');
      if (isFullClose) {
        state.cooldowns[symbol] = nowMs + (isStop ? this.params.stopLossCooldownMs : this.params.entryCooldownMs);
      }
      return true;
    } catch (err) {
      if (err instanceof PredictedApiError && err.code === 'cash_only' && err.details?.max_qty) {
        this.log.warn(`cash_only on ${symbol}; max_qty=${String(err.details.max_qty)} — will resync next tick`);
      } else {
        this.log.error(`SELL ${symbol} failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      return false;
    }
  }
}
