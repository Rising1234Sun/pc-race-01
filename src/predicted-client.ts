import type { PredictedAccount, PredictedOrder, PredictedPosition } from './types.ts';

export interface PlaceOrderParams {
  client_order_id: string;
  symbol: string;
  asset_class: 'crypto';
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  qty?: string;
  notional?: string;
  limit_price?: string;
  position_effect?: 'open' | 'close';
  time_in_force: 'gtc';
}

export interface PlaceOrderResponse {
  order: PredictedOrder;
  receipt: Record<string, unknown>;
}

export interface WindowSnapshotResponse {
  complete: boolean;
  gates: {
    orders_accepted: number;
    tagged_orders: number;
    window_fills: number;
    pre_window_fills: number;
    out_of_class_fills: number;
    liquidations: number;
  };
  splits: Array<{
    day: string;
    open_equity: string;
    close_equity: string;
    return: string;
    rf: string;
    fills: number;
  }>;
  summary: {
    start_equity: string;
    end_equity: string;
    total_return: string;
    max_drawdown: string;
    mppm_gamma10: string;
    mppm_gamma3: string;
  };
}

export class PredictedApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown> | null;

  constructor(status: number, code: string, message: string, details: Record<string, unknown> | null = null) {
    super(`HTTP ${status} (${code}): ${message}`);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class PredictedClient {
  private readonly baseUrl: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;

  constructor(baseUrl: string, apiKey: string, timeoutMs = 15_000) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.timeoutMs = timeoutMs;
  }

  private async request<T>(method: string, path: string, body?: unknown, maxAttempts = 5): Promise<T> {
    const url = `${this.baseUrl}${path}`;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const res = await fetch(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'User-Agent': 'meridian-digital/1.0',
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        const raw = await res.text();
        if (res.status === 429) {
          const retryAfter = Number(res.headers.get('retry-after') ?? '2');
          const waitMs = Math.max(1_000, Math.min(15_000, (Number.isFinite(retryAfter) ? retryAfter : 2) * 1000));
          lastError = new PredictedApiError(429, 'rate_limited', raw.slice(0, 200));
          await sleep(waitMs);
          continue;
        }
        if (res.status === 503 || res.status >= 500) {
          lastError = new PredictedApiError(res.status, 'server_error', raw.slice(0, 200));
          await sleep(600 * attempt + Math.floor(Math.random() * 250));
          continue;
        }

        const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        if (!res.ok) {
          const code = typeof parsed.code === 'string' ? parsed.code : 'api_error';
          const msg = typeof parsed.message === 'string' ? parsed.message : raw.slice(0, 300);
          const details =
            parsed.details && typeof parsed.details === 'object'
              ? (parsed.details as Record<string, unknown>)
              : null;
          throw new PredictedApiError(res.status, code, msg, details);
        }
        return parsed as T;
      } catch (err) {
        if (err instanceof PredictedApiError && err.status >= 400 && err.status < 500 && err.status !== 429) {
          throw err;
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxAttempts) {
          await sleep(650 * attempt + Math.floor(Math.random() * 250));
        }
      }
    }
    throw lastError ?? new Error(`Request failed: ${method} ${path}`);
  }

  async getAccount(): Promise<PredictedAccount> {
    return this.request<PredictedAccount>('GET', '/v1/account');
  }

  async getPositions(): Promise<PredictedPosition[]> {
    const res = await this.request<{ items?: PredictedPosition[] }>('GET', '/v1/positions');
    return res.items ?? [];
  }

  async listOrders(status: 'open' | 'closed' | 'all' = 'open', limit = 100): Promise<PredictedOrder[]> {
    const res = await this.request<{ items?: PredictedOrder[] }>(
      'GET',
      `/v1/orders?status=${status}&limit=${limit}`,
    );
    return res.items ?? [];
  }

  async getOrder(orderId: string): Promise<PredictedOrder> {
    return this.request<PredictedOrder>('GET', `/v1/orders/${encodeURIComponent(orderId)}`);
  }

  async placeOrder(params: PlaceOrderParams): Promise<PlaceOrderResponse> {
    return this.request<PlaceOrderResponse>('POST', '/v1/orders', params);
  }

  async cancelOrder(orderId: string): Promise<PredictedOrder> {
    return this.request<PredictedOrder>('DELETE', `/v1/orders/${encodeURIComponent(orderId)}`);
  }

  async getWindowSnapshot(handle: string, fromIso: string, toIso: string): Promise<WindowSnapshotResponse> {
    const q = `/v1/agents/${encodeURIComponent(handle)}/window?from=${encodeURIComponent(fromIso)}&to=${encodeURIComponent(toIso)}&class=crypto`;
    return this.request<WindowSnapshotResponse>('GET', q);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
