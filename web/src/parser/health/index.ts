import type { GuideLog } from '../types';
import { debugLogAnchorMs, dayAnchorMs, firstTimestampMsOfDay } from '../debugTimestamps';
import { parseBltText } from '../parseBlt';
import { scanDebugLog } from './debugScan';
import { buildNightHealth, type BacklashMeasurement } from './buildHealth';
import type { NightHealth } from './types';

export * from './types';
export * from './limits';
export { scanDebugLog } from './debugScan';
export type { DebugLine, DebugScan, ErrorKey, LostReason, Device } from './debugScan';
export { buildNightHealth } from './buildHealth';

const DAY_MS = 86_400_000;

/** Earliest section start in the guide log (local epoch ms), or null. */
const firstStartMs = (log: GuideLog): number | null => {
  const all = [...log.sessions.map((s) => s.startsMs), ...log.calibrations.map((c) => c.startsMs)]
    .filter((t): t is number => t != null);
  return all.length ? Math.min(...all) : null;
};

/** Wall-clock midnight to anchor the debug log's HH:MM:SS times on, or null when the guide log has no dates. */
export function debugAnchorFor(log: GuideLog, debugText: string): number | null {
  const start = firstStartMs(log);
  if (start == null) return null;
  const head = debugText.slice(0, 8_000).split('\n');
  return debugLogAnchorMs(start, firstTimestampMsOfDay(head));
}

/**
 * Night health for one log: the guide log alone, plus the debug log when its
 * text is available. Pure; the caller handles reading the file and caching.
 */
export function computeNightHealth(log: GuideLog, debugText: string | null): NightHealth {
  if (!debugText) return buildNightHealth({ log, scan: null });
  const anchor = debugAnchorFor(log, debugText)
    ?? dayAnchorMs(Date.now());
  const scan = scanDebugLog(debugText, anchor);
  const firstMs = anchor + (firstTimestampMsOfDay(debugText.slice(0, 8_000).split('\n')) ?? 0);
  const blt: BacklashMeasurement[] = [];
  for (const seq of parseBltText(debugText)) {
    const m = /^(\d{2}):(\d{2}):(\d{2})/.exec(seq.timestamp);
    if (!m || !(seq.blMs > 0)) continue;
    let t = anchor + ((+m[1] * 60 + +m[2]) * 60 + +m[3]) * 1000;
    if (t < firstMs - 60_000) t += DAY_MS; // after midnight
    blt.push({ tMs: t, ms: seq.blMs, source: 'blt' });
  }
  return buildNightHealth({ log, scan, blt });
}
