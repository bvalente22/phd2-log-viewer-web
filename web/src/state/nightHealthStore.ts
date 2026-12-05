import { useEffect } from 'react';
import { create } from 'zustand';
import type { GuideLog } from '../parser';
import { computeNightHealth, type NightHealth } from '../parser/health';
import { validateDebugLogHeader } from '../parser/parseBlt';
import { resolveDebugLogFile } from '../storage/debugLogAccess';
import { getHealth, putHealth, HEALTH_VERSION } from '../storage/healthCache';
import { useLogStore } from './logStore';
import { useDebugPresenceStore } from './debugLogPresenceStore';

/**
 * Night health for the open log (`parser/health`): built from the guide log at
 * once, then rebuilt with the companion debug log when one is readable WITHOUT a
 * permission prompt (dragged in / zipped with the guide log, a granted folder, an
 * already-granted handle). The debug-log result is cached by the guide log's hash,
 * so reopening the log from Recents still shows it.
 *
 * Also holds whether the Night health view is open in the main pane: it replaces
 * the selected section's view until a section is picked again.
 */
type Status = 'idle' | 'loading' | 'ready';

/** Night health's two tabs: guiding RMS over the night, and errors & warnings. */
export type HealthTab = 'performance' | 'issues';
export type PerfTrend = 'off' | 'straight' | 'smooth';
export type PerfPer = 'section' | 'bin';
export interface PerfShow { total: boolean; ra: boolean; dec: boolean }

interface NightHealthState {
  /** Guide-log content hash the result belongs to. */
  hash: string | null;
  status: Status;
  health: NightHealth | null;
  /** The Night health view is showing in the main pane. */
  open: boolean;
  /** Opening the view always starts on the Performance tab. */
  setOpen: (open: boolean) => void;
  tab: HealthTab;
  setTab: (tab: HealthTab) => void;
  /** Performance-tab chart options (this session only). */
  perfTrend: PerfTrend;
  perfPer: PerfPer;
  perfShow: PerfShow;
  setPerf: (p: Partial<Pick<NightHealthState, 'perfTrend' | 'perfPer' | 'perfShow'>>) => void;
  /** Issue the view should open and scroll to (set by the guide-graph overlay). */
  focusId: string | null;
  /** Open the view on one issue (on the Errors & warnings tab). */
  openAt: (issueId: string) => void;
  clearFocus: () => void;
  /** Resolve the open log's health. Cheap and safe to call repeatedly. */
  ensureForCurrentLog: () => Promise<void>;
}

// A trigger that arrives mid-lookup (the bundle flow stashes the debug log just
// AFTER the guide log loads) re-runs the lookup once it ends.
let rerun = false;

export const useNightHealthStore = create<NightHealthState>((set, get) => ({
  hash: null,
  status: 'idle',
  health: null,
  open: false,
  setOpen: (open) => set(open ? { open, tab: 'performance' } : { open }),
  tab: 'performance',
  setTab: (tab) => set({ tab }),
  perfTrend: 'smooth',
  perfPer: 'section',
  perfShow: { total: true, ra: true, dec: true },
  setPerf: (p) => set(p),
  focusId: null,
  openAt: (issueId) => set({ open: true, tab: 'issues', focusId: issueId }),
  clearFocus: () => set({ focusId: null }),

  ensureForCurrentLog: async () => {
    const { log, meta } = useLogStore.getState();
    if (!log || !meta) {
      set({ hash: null, status: 'idle', health: null, open: false });
      return;
    }
    const { hash, status, health } = get();
    if (hash === meta.hash && status === 'loading') {
      rerun = true;
      return;
    }
    // Done once the debug log has been used; a guide-only result is retried
    // whenever the set of available debug logs changes.
    if (hash === meta.hash && status === 'ready' && health?.hasDebug) return;
    rerun = false;
    const sameLog = hash === meta.hash;
    set({
      hash: meta.hash,
      status: 'loading',
      // Show the guide-log-only result straight away; the debug log refines it.
      health: sameLog && health ? health : computeNightHealth(log, null),
      open: sameLog ? get().open : false,
    });
    const full = await lookUp(log, meta.hash, meta.name);
    if (get().hash !== meta.hash) return; // another log opened meanwhile
    set({ status: 'ready', ...(full ? { health: full } : {}) });
    if (rerun) {
      rerun = false;
      await get().ensureForCurrentLog();
    }
  },
}));

// Picking a section (sidebar, keyboard, an issue's section button) leaves Night health.
useLogStore.subscribe((s, prev) => {
  if (s.selectedSection !== prev.selectedSection && useNightHealthStore.getState().open) {
    useNightHealthStore.setState({ open: false });
  }
});

async function lookUp(log: GuideLog, hash: string, guideLogName: string): Promise<NightHealth | null> {
  try {
    const cached = await getHealth(hash);
    if (cached?.version === HEALTH_VERSION) return cached.health;
    const file = await resolveDebugLogFile(guideLogName, { prompt: false });
    if (!file) return null;
    const head = await file.slice(0, 200).text();
    if (validateDebugLogHeader(head.split('\n')[0]) !== null) return null;
    const health = computeNightHealth(log, await file.text());
    try {
      await putHealth(hash, health);
    } catch {
      // Caching is best-effort; the result still shows this session.
    }
    return health;
  } catch {
    return null; // unreadable file / zip entry, IDB failure — keep the guide-log result
  }
}

/** Keep the open log's health current: run on log change and whenever the set
 *  of available debug logs changes. Mount once, near the app root. */
export function useNightHealthScan(): void {
  const hash = useLogStore((s) => s.meta?.hash ?? null);
  const debugHashes = useDebugPresenceStore((s) => s.hashes);
  useEffect(() => {
    void useNightHealthStore.getState().ensureForCurrentLog();
  }, [hash, debugHashes]);
}

/** The open log's health, or null while there is none. */
export function useNightHealth(): NightHealth | null {
  const hash = useLogStore((s) => s.meta?.hash ?? null);
  return useNightHealthStore((s) => (s.hash === hash ? s.health : null));
}
