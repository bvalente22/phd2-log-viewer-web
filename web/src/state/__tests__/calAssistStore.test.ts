// @vitest-environment node
// (node: its File has .text(), which the store uses to read the debug log.)
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../logStore', () => ({ useLogStore: { getState: vi.fn() } }));
vi.mock('../../storage/debugLogAccess', () => ({
  resolveDebugLogFile: vi.fn(),
  getStashedDebugLogHashes: vi.fn(() => []),
}));
vi.mock('../../storage/calAssistCache', () => ({
  CAL_ASSIST_SCAN_VERSION: 1,
  getCalAssist: vi.fn(),
  putCalAssist: vi.fn(async () => {}),
}));

import { useLogStore } from '../logStore';
import { resolveDebugLogFile } from '../../storage/debugLogAccess';
import { getCalAssist, putCalAssist } from '../../storage/calAssistCache';
import { useCalAssistStore } from '../calAssistStore';
import type { GuideLog } from '../../parser';

const logState = useLogStore.getState as unknown as ReturnType<typeof vi.fn>;
const resolveMock = resolveDebugLogFile as unknown as ReturnType<typeof vi.fn>;
const getCacheMock = getCalAssist as unknown as ReturnType<typeof vi.fn>;
const putCacheMock = putCalAssist as unknown as ReturnType<typeof vi.fn>;

const calStart = new Date(2026, 7, 17, 21, 7, 6).getTime();
const logWith = (cals: number): GuideLog => ({
  phdVersion: '2.6.13',
  sessions: [],
  calibrations: Array.from({ length: cals }, () => ({
    date: '2026-08-17 21:07:06', startsMs: calStart, hdr: [], device: 'MOUNT' as const, entries: [],
    outcome: 'complete' as const, failure: null,
  })),
  sections: Array.from({ length: cals }, (_, idx) => ({ type: 'CALIBRATION' as const, idx })),
});
const open = (log: GuideLog | null, hash = 'h1') =>
  logState.mockReturnValue(log ? { log, meta: { hash, name: 'PHD2_GuideLog_x.txt' } } : { log: null, meta: null });

const debugFile = (body: string[]) => new File([[
  '21:00:00.000 00.000 1 PHD2 version 2.6.13 begins execution with:',
  ...body,
].join('\n')], 'PHD2_DebugLog_x.txt');
const usedGood = debugFile([
  '21:05:49.962 00.001 1 CalAsst: slew from ra 23.21, dec 90.0 to ra 17.57, dec 0.0, M/F = 0',
  '21:07:06.100 00.001 1 Changing from state SELECTED to CALIBRATING_PRIMARY',
  '21:09:32.940 00.001 1 guider state => CALIBRATED',
  '21:09:33.680 00.001 1 CalAsst: good result',
]);

const ensure = () => useCalAssistStore.getState().ensureForCurrentLog();

beforeEach(() => {
  useCalAssistStore.setState({ hash: null, status: 'idle', results: [] });
  resolveMock.mockReset();
  getCacheMock.mockReset();
  getCacheMock.mockResolvedValue(undefined);
  putCacheMock.mockClear();
});

describe('calAssistStore', () => {
  it('uses the cached result without touching the debug log', async () => {
    open(logWith(1));
    const cached = [{ used: true, verdict: 'acceptable', reason: 'Rates' }];
    getCacheMock.mockResolvedValue({ key: 'h1', version: 1, results: cached, updatedAt: 0 });
    await ensure();
    expect(useCalAssistStore.getState()).toMatchObject({ hash: 'h1', status: 'ready', results: cached });
    expect(resolveMock).not.toHaveBeenCalled();
  });

  it('scans a debug log readable without a prompt, and caches the result', async () => {
    open(logWith(1));
    resolveMock.mockResolvedValue(usedGood);
    await ensure();
    expect(resolveMock).toHaveBeenCalledWith('PHD2_GuideLog_x.txt', { prompt: false });
    const expected = [{ used: true, verdict: 'good', reason: null }];
    expect(useCalAssistStore.getState()).toMatchObject({ status: 'ready', results: expected });
    expect(putCacheMock).toHaveBeenCalledWith('h1', expected);
  });

  it('rescans when the cached result is from an older scan version', async () => {
    open(logWith(1));
    getCacheMock.mockResolvedValue({ key: 'h1', version: 0, results: [null], updatedAt: 0 });
    resolveMock.mockResolvedValue(usedGood);
    await ensure();
    expect(useCalAssistStore.getState().results).toEqual([{ used: true, verdict: 'good', reason: null }]);
  });

  it('is unavailable with no readable debug log, and retries on the next trigger', async () => {
    open(logWith(1));
    resolveMock.mockResolvedValue(null);
    await ensure();
    expect(useCalAssistStore.getState()).toMatchObject({ status: 'unavailable', results: [] });
    resolveMock.mockResolvedValue(usedGood); // e.g. the bundle's debug log got stashed
    await ensure();
    expect(useCalAssistStore.getState().status).toBe('ready');
  });

  it('re-runs once when triggered while a lookup that finds nothing is in flight', async () => {
    open(logWith(1));
    let finishFirst!: (f: File | null) => void;
    resolveMock.mockImplementationOnce(() => new Promise((r) => { finishFirst = r; }));
    resolveMock.mockResolvedValue(usedGood);
    const first = ensure();
    await vi.waitFor(() => expect(resolveMock).toHaveBeenCalledTimes(1));
    await ensure(); // arrives mid-lookup → queued
    finishFirst(null);
    await first;
    expect(resolveMock).toHaveBeenCalledTimes(2);
    expect(useCalAssistStore.getState().status).toBe('ready');
  });

  it('is ready with no results for a log without calibrations', async () => {
    open(logWith(0));
    await ensure();
    expect(useCalAssistStore.getState()).toMatchObject({ status: 'ready', results: [] });
    expect(getCacheMock).not.toHaveBeenCalled();
    expect(resolveMock).not.toHaveBeenCalled();
  });

  it('ignores a file that is not a PHD2 debug log', async () => {
    open(logWith(1));
    resolveMock.mockResolvedValue(new File(['just some text\n'], 'PHD2_DebugLog_x.txt'));
    await ensure();
    expect(useCalAssistStore.getState().status).toBe('unavailable');
    expect(putCacheMock).not.toHaveBeenCalled();
  });

  it("drops a lookup's result when another log opened meanwhile", async () => {
    open(logWith(1), 'h1');
    let finish!: (f: File | null) => void;
    resolveMock.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const first = ensure();
    await vi.waitFor(() => expect(resolveMock).toHaveBeenCalledTimes(1));
    open(logWith(0), 'h2');
    await ensure();
    finish(usedGood);
    await first;
    expect(useCalAssistStore.getState()).toMatchObject({ hash: 'h2', status: 'ready', results: [] });
  });

  it('goes idle when no log is open', async () => {
    useCalAssistStore.setState({ hash: 'h1', status: 'ready', results: [null] });
    open(null);
    await ensure();
    expect(useCalAssistStore.getState()).toMatchObject({ hash: null, status: 'idle', results: [] });
  });
});
