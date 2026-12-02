import { get, set } from 'idb-keyval';
import type { CalAssistResult } from '../parser/calibrationAssistant';

const PREFIX = 'calasst:';

/** Bump when the scan rules change so stale results are recomputed. */
export const CAL_ASSIST_SCAN_VERSION = 1;

/**
 * Per-log Calibration Assistant results, persisted by the guide log's content
 * hash (the same `meta.hash` the other sidecars use). Scanning needs the debug
 * log, which a later session usually can't read without a permission prompt —
 * so the result of the one scan is kept, and reopening the log from Recents
 * still shows each calibration's CA indicator.
 */
export interface CalAssistRecord {
  /** Guide-log content hash (without the `calasst:` prefix). */
  key: string;
  version: number;
  /** One entry per `log.calibrations` index; null = the debug log didn't cover it. */
  results: (CalAssistResult | null)[];
  updatedAt: number;
}

export async function getCalAssist(key: string): Promise<CalAssistRecord | undefined> {
  return get<CalAssistRecord>(PREFIX + key);
}

export async function putCalAssist(key: string, results: (CalAssistResult | null)[]): Promise<void> {
  await set(PREFIX + key, {
    key, version: CAL_ASSIST_SCAN_VERSION, results, updatedAt: Date.now(),
  } satisfies CalAssistRecord);
}
