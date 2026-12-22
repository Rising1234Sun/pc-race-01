import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMPETITION_SLUG } from './config.ts';

const RFC4648_LOWER = 'abcdefghijklmnopqrstuvwxyz234567';

export function encodeBase32Lower(buf: Uint8Array): string {
  let result = '';
  let acc = 0;
  let bits = 0;
  for (const byte of buf) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += RFC4648_LOWER[(acc >>> bits) & 31];
    }
  }
  if (bits > 0) {
    result += RFC4648_LOWER[(acc << (5 - bits)) & 31];
  }
  return result;
}

export function buildBindNonce(
  competitionSlug: string,
  makefunAccountId: string,
  predictedAgentId: string,
): string {
  const preimage = [
    'makefun predicted bind v1',
    competitionSlug,
    makefunAccountId,
    predictedAgentId,
  ].join('\n');
  const digest = createHash('sha256').update(preimage, 'utf8').digest();
  return `mf1:${encodeBase32Lower(digest).slice(0, 40)}`;
}

function readRequiredEnv(keys: string[]): string {
  for (const key of keys) {
    const val = process.env[key]?.trim();
    if (val) return val;
  }
  throw new Error(`Missing required env variable: ${keys.join(' | ')}`);
}

async function postOrderWithRetry(
  apiBase: string,
  apiKey: string,
  payload: Record<string, unknown>,
  maxAttempts = 5,
): Promise<{ order: Record<string, unknown>; receipt: Record<string, unknown> }> {
  const endpoint = `${apiBase.replace(/\/+$/, '')}/v1/orders`;
  let lastErr: Error | null = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'User-Agent': 'meridian-digital/1.0',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
      const text = await res.text();
      if (res.status === 503 || res.status === 429 || res.status >= 500) {
        lastErr = new Error(`Transient HTTP ${res.status}: ${text.slice(0, 300)}`);
        await new Promise((r) => setTimeout(r, 800 * attempt));
        continue;
      }
      if (!res.ok) {
        throw new Error(`Bind order rejected HTTP ${res.status}: ${text.slice(0, 400)}`);
      }
      const parsed = JSON.parse(text) as { order?: Record<string, unknown>; receipt?: Record<string, unknown> };
      if (!parsed.order || !parsed.receipt) {
        throw new Error('Bind response missing order or receipt field');
      }
      return { order: parsed.order, receipt: parsed.receipt };
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 800 * attempt));
      }
    }
  }
  throw lastErr ?? new Error('Bind order failed');
}

async function runBind(): Promise<void> {
  const apiBase = process.env.PREDICTED_API_URL?.trim() || process.env.CT_API_URL?.trim() || 'https://api.predicted.gg';
  const apiKey = readRequiredEnv(['CT_API_KEY']);
  const accountId = readRequiredEnv(['MAKEFUN_ACCOUNT_ID']);
  const agentId = readRequiredEnv(['PREDICTED_AGENT_ID']);
  const handle = readRequiredEnv(['PREDICTED_AGENT_HANDLE']);
  const slug = process.env.COMPETITION_SLUG?.trim() || COMPETITION_SLUG;
  const outPath = resolve(process.env.PREDICTED_OUT?.trim() || 'PREDICTED.json');

  const nonce = buildBindNonce(slug, accountId, agentId);
  const body = {
    client_order_id: nonce,
    symbol: 'BTC-USD',
    asset_class: 'crypto',
    side: 'buy',
    type: 'limit',
    qty: '0.0001',
    limit_price: '1',
    time_in_force: 'gtc',
  };

  const accepted = await postOrderWithRetry(apiBase, apiKey, body);
  const outputDoc = {
    handle,
    order: accepted.order,
    receipt: accepted.receipt,
  };
  writeFileSync(outPath, `${JSON.stringify(outputDoc, null, 2)}\n`, 'utf8');
  const orderId = String(accepted.receipt.order_id ?? accepted.order.id ?? '');
  console.log(`Bind receipt written to ${outPath} | handle=@${handle} | nonce=${nonce} | order=${orderId}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runBind().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
