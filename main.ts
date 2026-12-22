import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

interface BindReceiptPayload {
  handle?: unknown;
  order?: {
    client_order_id?: unknown;
    symbol?: unknown;
    asset_class?: unknown;
  };
  receipt?: {
    agent_id?: unknown;
    order_id?: unknown;
    signature?: unknown;
  };
}

const MAX_BIND_BYTES = 16_384;
const NONCE_PATTERN = /^mf1:[a-z2-7]{40}$/;

function assertValidReceipt(rawBytes: Buffer): void {
  if (rawBytes.byteLength === 0 || rawBytes.byteLength > MAX_BIND_BYTES) {
    throw new Error(`Invalid PREDICTED.json size: ${rawBytes.byteLength} bytes`);
  }
  const parsed = JSON.parse(rawBytes.toString('utf8')) as BindReceiptPayload;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('PREDICTED.json must contain a JSON object');
  }
  const hasHandle = typeof parsed.handle === 'string' && parsed.handle.trim().length > 0;
  const hasAgentId = typeof parsed.receipt?.agent_id === 'string' && parsed.receipt.agent_id.trim().length > 0;
  if (!hasHandle && !hasAgentId) {
    throw new Error('PREDICTED.json missing handle and receipt.agent_id');
  }
  const clientOrderId = parsed.order?.client_order_id;
  if (typeof clientOrderId !== 'string' || !NONCE_PATTERN.test(clientOrderId)) {
    throw new Error('PREDICTED.json order.client_order_id does not match mf1:<40-char base32>');
  }
  if (parsed.order?.asset_class !== 'crypto') {
    throw new Error(`PREDICTED.json order.asset_class must be "crypto", got ${String(parsed.order?.asset_class)}`);
  }
  if (!parsed.receipt || (typeof parsed.receipt.signature !== 'string' && typeof parsed.receipt.signature !== 'object')) {
    throw new Error('PREDICTED.json missing receipt.signature');
  }
}

function main(): void {
  const botDir = process.env.MAKEFUN_BOT_DIR || '/bot';
  const outputDir = process.env.MAKEFUN_OUTPUT_DIR || '/output';
  const sourcePath = join(botDir, 'PREDICTED.json');
  const targetPath = join(outputDir, 'PREDICTED.json');

  const rawBytes = readFileSync(sourcePath);
  assertValidReceipt(rawBytes);

  mkdirSync(outputDir, { recursive: true });
  writeFileSync(targetPath, rawBytes);
}

main();
