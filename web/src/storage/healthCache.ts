import { get, set } from 'idb-keyval';
import type { NightHealth } from '../parser/health';

const PREFIX = 'health:';

/** Bump when the health rules or the NightHealth shape change, so stale results are recomputed. */
export const HEALTH_VERSION = 2; // 2: capture errors (own category)

/**
 * Per-log Night health built WITH the debug log, persisted by the guide log's
 * content hash (the same `meta.hash` the other sidecars use). A later session
 * usually can't read the debug log without a permission prompt, so the one
 * full result is kept; guide-log-only results are cheap and never cached.
 */
export interface HealthRecord {
  key: string;
  version: number;
  health: NightHealth;
  updatedAt: number;
}

export async function getHealth(key: string): Promise<HealthRecord | undefined> {
  return get<HealthRecord>(PREFIX + key);
}

export async function putHealth(key: string, health: NightHealth): Promise<void> {
  await set(PREFIX + key, {
    key, version: HEALTH_VERSION, health, updatedAt: Date.now(),
  } satisfies HealthRecord);
}
