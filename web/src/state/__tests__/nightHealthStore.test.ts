// @vitest-environment node
// (node: its File has .text(), which the store uses to read the debug log.)
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../logStore', () => ({ useLogStore: { getState: vi.fn(), subscribe: vi.fn() } }));
vi.mock('../../storage/debugLogAccess', () => ({
  resolveDebugLogFile: vi.fn(),
  getStashedDebugLogHashes: vi.fn(() => []),
}));
vi.mock('../../storage/healthCache', () => ({
  HEALTH_VERSION: 1,
  getHealth: vi.fn(),
  putHealth: vi.fn(async () => {}),
}));

import { useLogStore } from '../logStore';
import { resolveDebugLogFile } from '../../storage/debugLogAccess';
import { getHealth, putHealth } from '../../storage/healthCache';
import { useNightHealthStore } from '../nightHealthStore';
import { parseLog } from '../../parser/parseLog';
import type { GuideLog } from '../../parser';

const logState = useLogStore.getState as unknown as ReturnType<typeof vi.fn>;
const resolveMock = resolveDebugLogFile as unknown as ReturnType<typeof vi.fn>;
const getCacheMock = getHealth as unknown as ReturnType<typeof vi.fn>;
const putCacheMock = putHealth as unknown as ReturnType<typeof vi.fn>;

const guideLog = (): GuideLog => parseLog([
  'PHD2 version 2.6.14, Log version 2.5. Log enabled at 2026-12-01 17:23:13',
  '',
  'Guiding Begins at 2026-12-01 19:00:00',
  'Mount = Gemini, connected, guiding enabled, xAngle = 0.0, xRate = 6.5, yAngle = 90.0, yRate = 7.0, parity = +/+',
  'Frame,Time,mount,dx,dy,RARawDistance,DECRawDistance,RAGuideDistance,DECGuideDistance,RADuration,RADirection,DECDuration,DECDirection,XStep,YStep,StarMass,SNR,ErrorCode',
  '1,2.000,"Mount",0.1,0.1,0.1,0.1,0.1,0.1,10,E,10,N,,,1000,50.0,0',
  '2,4.000,"Mount",0.1,0.1,0.1,0.1,0.1,0.1,10,E,10,N,,,1000,50.0,0',
  'Guiding Ends at 2026-12-01 19:00:04',
  '',
].join('\n'));

const open = (log: GuideLog | null, hash = 'h1') =>
  logState.mockReturnValue(log ? { log, meta: { hash, name: 'PHD2_GuideLog_x.txt' } } : { log: null, meta: null });

const debugFile = new File([[
  '18:00:00.000 00.000 1 PHD2 version 2.6.14 begins execution with:',
  '19:00:02.000 00.000 1 Error thrown from C:\\src\\scope_ascom.cpp:649->ASCOM Scope: scope is still moving after 1 second',
].join('\n')], 'PHD2_DebugLog_x.txt');

const ensure = () => useNightHealthStore.getState().ensureForCurrentLog();

beforeEach(() => {
  useNightHealthStore.setState({ hash: null, status: 'idle', health: null, open: false });
  resolveMock.mockReset();
  getCacheMock.mockReset();
  getCacheMock.mockResolvedValue(undefined);
  putCacheMock.mockClear();
});

describe('nightHealthStore', () => {
  it('keeps the guide-log result when no debug log is readable, and retries later', async () => {
    open(guideLog());
    resolveMock.mockResolvedValue(null);
    await ensure();
    const s = useNightHealthStore.getState();
    expect(s.status).toBe('ready');
    expect(s.health?.hasDebug).toBe(false);
    expect(putCacheMock).not.toHaveBeenCalled();

    resolveMock.mockResolvedValue(debugFile); // e.g. the bundle's debug log got stashed
    await ensure();
    expect(useNightHealthStore.getState().health?.hasDebug).toBe(true);
  });

  it('scans a debug log readable without a prompt, and caches the result', async () => {
    open(guideLog());
    resolveMock.mockResolvedValue(debugFile);
    await ensure();
    expect(resolveMock).toHaveBeenCalledWith('PHD2_GuideLog_x.txt', { prompt: false });
    const h = useNightHealthStore.getState().health!;
    expect(h.issues.find((i) => i.kind === 'pulseGuideFailed')?.count).toBe(1);
    expect(putCacheMock).toHaveBeenCalledWith('h1', h);
    // Done: a later trigger doesn't read the file again.
    await ensure();
    expect(resolveMock).toHaveBeenCalledTimes(1);
  });

  it('uses the cached result without touching the debug log', async () => {
    open(guideLog());
    const cached = { hasDebug: true, issues: [], problems: 0, warnings: 0 };
    getCacheMock.mockResolvedValue({ key: 'h1', version: 1, health: cached, updatedAt: 0 });
    await ensure();
    expect(useNightHealthStore.getState().health).toBe(cached);
    expect(resolveMock).not.toHaveBeenCalled();
  });

  it('ignores a cached result from an older version', async () => {
    open(guideLog());
    getCacheMock.mockResolvedValue({ key: 'h1', version: 0, health: { hasDebug: true }, updatedAt: 0 });
    resolveMock.mockResolvedValue(debugFile);
    await ensure();
    expect(useNightHealthStore.getState().health?.issues.length).toBeGreaterThan(0);
  });

  it('opens on the Performance tab, and on Errors & warnings from an issue', () => {
    const st = useNightHealthStore.getState;
    st().setTab('issues');
    st().setOpen(true);
    expect(st().tab).toBe('performance');
    st().setOpen(false);
    st().openAt('err-1');
    expect(st()).toMatchObject({ open: true, tab: 'issues', focusId: 'err-1' });
  });

  it('closes the view when another log opens, and goes idle with none', async () => {
    open(guideLog(), 'h1');
    resolveMock.mockResolvedValue(null);
    await ensure();
    useNightHealthStore.getState().setOpen(true);
    open(guideLog(), 'h2');
    await ensure();
    expect(useNightHealthStore.getState()).toMatchObject({ hash: 'h2', open: false });
    open(null);
    await ensure();
    expect(useNightHealthStore.getState()).toMatchObject({ hash: null, status: 'idle', health: null });
  });

  it("drops a lookup's result when another log opened meanwhile", async () => {
    open(guideLog(), 'h1');
    let finish!: (f: File | null) => void;
    resolveMock.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const first = ensure();
    await vi.waitFor(() => expect(resolveMock).toHaveBeenCalledTimes(1));
    open(guideLog(), 'h2');
    resolveMock.mockResolvedValue(null);
    await ensure();
    finish(debugFile);
    await first;
    expect(useNightHealthStore.getState()).toMatchObject({ hash: 'h2' });
    expect(useNightHealthStore.getState().health?.hasDebug).toBe(false);
  });
});
