import { useEffect } from 'react';
import { create } from 'zustand';
import type { GuideLog } from '../parser';
import { scanCalibrationAssistant, type CalAssistResult } from '../parser/calibrationAssistant';
import { validateDebugLogHeader } from '../parser/parseBlt';
import { resolveDebugLogFile } from '../storage/debugLogAccess';
import { getCalAssist, putCalAssist, CAL_ASSIST_SCAN_VERSION } from '../storage/calAssistCache';
import { useLogStore } from './logStore';
import { useDebugPresenceStore } from './debugLogPresenceStore';

/**
 * Whether PHD2's Calibration Assistant was used for each calibration of the open
 * log — read from the companion debug log (`parser/calibrationAssistant.ts`).
 *
 * Results come from the per-log `calasst:` cache, else from scanning a debug
 * log that is readable WITHOUT a permission prompt (dragged in / zipped with
 * the guide log, a granted folder, an already-granted handle). This runs in
 * the background, so it never prompts; with no readable debug log the status
 * is `unavailable` and the calibrations show no indicator. A later trigger (a
 * debug log arriving — the bundle flow stashes it just AFTER the guide log
 * loads) retries.
 */
type Status = 'idle' | 'loading' | 'ready' | 'unavailable';

interface CalAssistState {
  /** Guide-log content hash the results belong to. */
  hash: string | null;
  status: Status;
  /** One entry per `log.calibrations` index (null = can't tell); empty unless ready. */
  results: (CalAssistResult | null)[];
  /** Resolve the open log's results. Cheap and safe to call repeatedly. */
  ensureForCurrentLog: () => Promise<void>;
}

// A trigger that arrives while a lookup is in flight (e.g. the debug log was
// stashed after the lookup already missed it) re-runs the lookup once it ends.
let rerun = false;

export const useCalAssistStore = create<CalAssistState>((set, get) => ({
  hash: null,
  status: 'idle',
  results: [],

  ensureForCurrentLog: async () => {
    const { log, meta } = useLogStore.getState();
    if (!log || !meta) {
      set({ hash: null, status: 'idle', results: [] });
      return;
    }
    const { hash, status } = get();
    if (hash === meta.hash && status === 'ready') return;
    if (hash === meta.hash && status === 'loading') {
      rerun = true;
      return;
    }
    if (log.calibrations.length === 0) {
      set({ hash: meta.hash, status: 'ready', results: [] });
      return;
    }
    rerun = false;
    set({ hash: meta.hash, status: 'loading', results: [] });
    const results = await lookUp(log, meta.hash, meta.name);
    if (get().hash !== meta.hash) return; // another log opened meanwhile
    if (results) {
      set({ status: 'ready', results });
      return;
    }
    set({ status: 'unavailable' });
    if (rerun) {
      rerun = false;
      await get().ensureForCurrentLog();
    }
  },
}));

async function lookUp(
  log: GuideLog, hash: string, guideLogName: string,
): Promise<(CalAssistResult | null)[] | null> {
  try {
    const cached = await getCalAssist(hash);
    if (cached?.version === CAL_ASSIST_SCAN_VERSION && cached.results.length === log.calibrations.length) {
      return cached.results;
    }
    const file = await resolveDebugLogFile(guideLogName, { prompt: false });
    if (!file) return null;
    const head = await file.slice(0, 200).text();
    if (validateDebugLogHeader(head.split('\n')[0]) !== null) return null;
    const results = scanCalibrationAssistant(await file.text(), log.calibrations.map((c) => c.startsMs));
    try {
      await putCalAssist(hash, results);
    } catch {
      // Caching is best-effort; the results still show this session.
    }
    return results;
  } catch {
    return null; // unreadable file / zip entry, IDB failure — show nothing
  }
}

/** Keep the open log's results current: run on log change and whenever the set
 *  of available debug logs changes. Mount once, near the app root. */
export function useCalAssistScan(): void {
  const hash = useLogStore((s) => s.meta?.hash ?? null);
  const debugHashes = useDebugPresenceStore((s) => s.hashes);
  useEffect(() => {
    void useCalAssistStore.getState().ensureForCurrentLog();
  }, [hash, debugHashes]);
}

const NONE: (CalAssistResult | null)[] = [];

/** The open log's per-calibration results (by `log.calibrations` index), or an
 *  empty list while unknown. */
export function useCalAssistResults(): (CalAssistResult | null)[] {
  const hash = useLogStore((s) => s.meta?.hash ?? null);
  return useCalAssistStore((s) => (s.status === 'ready' && s.hash === hash ? s.results : NONE));
}
