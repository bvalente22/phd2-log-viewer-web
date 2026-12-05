import { describe, it, expect } from 'vitest';
import { scanDebugLog, classifyError } from '../debugScan';

const SRC = 'C:\\cygwin\\home\\Andy\\projects\\phd2-build\\src\\';
const thrown = (time: string, file: string, msg: string) =>
  `${time} 00.001 15160 Error thrown from ${SRC}${file}->${msg}`;
const scan = (lines: string[]) => scanDebugLog(lines.join('\r\n'), 0);
const hms = (ms: number) => new Date(ms).toISOString().slice(11, 23);

describe('scanDebugLog', () => {
  it('folds an echo and a follow-on into the root error and attaches the alert', () => {
    const s = scan([
      '21:14:50.337 00.000 15160 Still moving',
      thrown('21:14:50.431', 'scope_ascom.cpp:649', 'ASCOM Scope: scope is still moving after 1 second'),
      thrown('21:14:50.432', 'scope.cpp:817', 'guide failed'),
      '21:14:50.432 00.000 3612 Alert: PulseGuide command to mount has failed - guiding is likely to be ineffective.',
      thrown('21:14:50.440', 'myframe_events.cpp:682', 'Error reported moving'),
    ]);
    expect(s.errorLines).toBe(3);
    expect(s.errors).toHaveLength(1);
    const e = s.errors[0];
    expect(e.key).toBe('pulseGuide');
    expect(e.device).toBe('mount');
    expect(e.root.line).toBe(2);
    expect(hms(e.root.tMs)).toBe('21:14:50.431');
    expect(e.root.text).toMatch(/^Error thrown from/);
    expect(e.follow.map((l) => l.line)).toEqual([3, 5]);
    expect(e.alert?.message).toMatch(/^PulseGuide command to mount has failed/);
    expect(s.messages).toHaveLength(0);
  });

  it('attaches a dialog shown just before the error it belongs to', () => {
    const s = scan([
      '17:23:30.746 00.239 13124 wxMessageBoxProxy(ASCOM driver problem during connection: Gemini is not responding. Is it connected?)',
      thrown('17:23:32.404', 'scope_ascom.cpp:358', 'ASCOM Scope: Could not set Connected property to true'),
    ]);
    expect(s.errors).toHaveLength(1);
    expect(s.errors[0].key).toBe('connect');
    expect(s.errors[0].alert?.kind).toBe('dialog');
    expect(s.errors[0].alert?.message).toContain('Gemini is not responding');
  });

  it('explains move failures while the Guiding Assistant has guide output off', () => {
    const s = scan([
      '18:44:39.165 00.011 3612 GuidingAssistant: Disabling guide output',
      '18:44:39.169 00.004 3612 MountGuidingEnabled: 0',
      thrown('18:44:40.170', 'worker_thread.cpp:328', 'Move failed'),
      thrown('18:44:40.208', 'myframe_events.cpp:682', 'Error reported moving'),
      '18:47:22.923 00.003 3612 MountGuidingEnabled: 1',
      thrown('18:47:30.000', 'worker_thread.cpp:328', 'Move failed'),
    ]);
    expect(s.explained.map((e) => [e.cause, e.ga])).toEqual([['guideOff', true], ['guideOff', true]]);
    expect(s.guideOff).toEqual([{ startMs: expect.any(Number), endMs: expect.any(Number), ga: true }]);
    // After guide output is back on, a bare "Move failed" is a real error again.
    expect(s.errors).toHaveLength(1);
  });

  it('explains interruptions shortly after Stop or a stop_capture request, and disconnect noise', () => {
    const s = scan([
      '21:30:35.751 00.458 3612 Stop button clicked',
      thrown('21:30:36.000', 'worker_thread.cpp:195', 'Capture failed'),
      thrown('21:30:36.010', 'myframe_events.cpp:557', 'Error reported capturing image'),
      '21:00:43.662 00.100 3612 evsrv: cli 0D3C5418 request: {"method":"stop_capture","id":1004}',
      thrown('21:00:44.000', 'worker_thread.cpp:195', 'Time lapse interrupted'),
      thrown('21:33:08.000', 'scope_ascom.cpp:903', 'ASCOM Scope: cannot get Declination when not connected to mount'),
      thrown('21:33:08.100', 'gear_dialog.cpp:1', 'OnButtonDisconnectRotator called with m_pRotator == NULL'),
    ]);
    expect(s.errors).toHaveLength(0);
    // "Error reported capturing image" is no longer folded in: it is a capture error.
    expect(s.explained.map((e) => e.cause)).toEqual(['stop', 'stop', 'disconnect', 'disconnect']);
    expect(s.captureErrors.map((c) => [c.cause, c.prior?.line])).toEqual([['stop', 2]]);
  });

  it('tracks capture errors with what came just before them', () => {
    const s = scan([
      // After a real camera error: cause "error", the error keeps no echo.
      thrown('02:23:22.800', 'worker_thread.cpp:195', 'Capture failed'),
      thrown('02:23:22.900', 'myframe_events.cpp:557', 'Error reported capturing image'),
      // Guide output off (not the GA), no throw just before.
      '02:30:00.000 00.000 3612 MountGuidingEnabled: 0',
      thrown('02:30:05.000', 'myframe_events.cpp:557', 'Error reported capturing image'),
      '02:31:00.000 00.000 3612 MountGuidingEnabled: 1',
      // Nothing logged before it; the earlier error is too long ago to count.
      thrown('03:00:00.000', 'myframe_events.cpp:557', 'Error reported capturing image'),
    ]);
    expect(s.errors).toHaveLength(1);
    expect(s.errors[0].follow).toHaveLength(0);
    expect(s.captureErrors.map((c) => c.cause)).toEqual(['error', 'guideOff', 'other']);
    expect(s.captureErrors.map((c) => c.prior?.line ?? null)).toEqual([1, null, null]);
    expect(s.captureErrors[0].text).toMatch(/Error reported capturing image$/);
  });

  it('treats a capture failure with no stop nearby as a camera error', () => {
    const s = scan([thrown('02:23:22.800', 'worker_thread.cpp:195', 'Capture failed')]);
    expect(s.errors.map((e) => [e.key, e.device])).toEqual([['camera', 'camera']]);
  });

  it('counts lost-star throws without listing them, and reads lost-star reasons from the status line', () => {
    const s = scan([
      thrown('18:50:26.000', 'guider_multistar.cpp:1', 'UpdateCurrentPosition():newStar not found'),
      '18:50:26.001 00.000 3612 Status Line: Star lost - low SNR',
      '18:50:27.001 00.000 3612 Status Line: Star lost - mass changed',
      '18:50:28.001 00.000 3612 Status Line: No star found',
      '18:50:29.001 00.000 3612 Status Line: No star selected',
    ]);
    expect(s.errors).toHaveLength(0);
    expect(s.lostStarLines).toBe(1);
    expect(s.lostStar.map((l) => l.reason)).toEqual(['lowSnr', 'massChanged', 'noStar']);
  });

  it('records refused action requests and ignores refused read-only polls', () => {
    const s = scan([
      '21:43:13.166 00.185 14012 evsrv: cli 0ED93AD0 request: {"method":"guide","params":[{"pixels":1.5}],"id":1003}',
      '21:43:13.170 00.001 14012 evsrv: cli 0ED93AD0 response: {"jsonrpc":"2.0","error":{"code":1,"message":"Cannot initiate guide while dither is in progress"},"id":1003}',
      '02:23:22.950 00.089 4880 evsrv: cli 0D085938 request: {"method":"get_star_image","id":"ad76d632"}',
      '02:23:22.952 00.002 4880 evsrv: cli 0D085938 response: {"jsonrpc":"2.0","error":{"code":2,"message":"no star selected"},"id":"ad76d632"}',
    ]);
    expect(s.refused.map((r) => [r.method, r.message])).toEqual([
      ['guide', 'Cannot initiate guide while dither is in progress'],
    ]);
  });

  it('keeps alerts that match no error as standalone messages', () => {
    const s = scan(['23:06:27.000 00.000 3612 Alert: Advisory: Calibration completed but RA and Dec rates vary by an unexpected amount']);
    expect(s.messages.map((m) => m.kind)).toEqual(['alert']);
  });

  it('rolls past midnight', () => {
    const s = scan([
      thrown('23:59:59.000', 'scope_ascom.cpp:1', 'ASCOM Scope: pulseguide command failed'),
      thrown('00:00:30.000', 'scope_ascom.cpp:1', 'ASCOM Scope: pulseguide command failed'),
    ]);
    expect(s.errors[1].root.tMs - s.errors[0].root.tMs).toBe(31_000);
  });
});

describe('classifyError', () => {
  it.each([
    ['scope_ascom.cpp', 'ASCOM Scope: pulseguide command failed: Illegal operation', 'pulseGuide', 'mount'],
    ['scope_ascom.cpp', 'ASCOM Scope: Could not set Connected property to true', 'connect', 'mount'],
    ['scope.cpp', 'RA calibration failed', 'calibration', 'mount'],
    ['worker_thread.cpp', 'Capture failed', 'camera', 'camera'],
    ['scope_ascom.cpp', 'attempt to guide while slewing', 'slewing', 'mount'],
    ['guider_multistar.cpp', 'Unable to AutoFind', 'starSelect', 'other'],
    ['myframe.cpp', 'File does not exist', 'other', 'other'],
  ])('%s %s → %s', (file, msg, key, device) => {
    expect(classifyError(file, msg)).toEqual({ key, device });
  });
});
