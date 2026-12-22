import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { RuntimeState } from './types.ts';

export function createInitialState(commit8: string): RuntimeState {
  return {
    version: 1,
    commit8,
    seq: 0,
    totalOrdersSubmitted: 0,
    totalTaggedOrders: 0,
    knownFillIds: [],
    positions: {},
    pendingOrders: {},
    cooldowns: {},
    splits: {},
    lastTickMs: 0,
  };
}

export class StateStore {
  private readonly filePath: string;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  load(commit8: string): RuntimeState {
    if (!existsSync(this.filePath)) {
      return createInitialState(commit8);
    }
    const raw = readFileSync(this.filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<RuntimeState>;
    const base = createInitialState(commit8);
    return {
      ...base,
      ...parsed,
      commit8,
      positions: parsed.positions ?? {},
      pendingOrders: parsed.pendingOrders ?? {},
      cooldowns: parsed.cooldowns ?? {},
      splits: parsed.splits ?? {},
      knownFillIds: Array.isArray(parsed.knownFillIds) ? parsed.knownFillIds.slice(-500) : [],
    };
  }

  save(state: RuntimeState): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    writeFileSync(tmpPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    renameSync(tmpPath, this.filePath);
  }
}
