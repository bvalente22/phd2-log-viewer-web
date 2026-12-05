import { describe, it, expect } from 'vitest';
import { parseLog } from '../../parseLog';
import { scanDebugLog } from '../debugScan';
import { buildNightHealth } from '../buildHealth';
import { computeNightHealth } from '..';
import { backlashSeverity, lostStarSeverity, orthoSeverity } from '../limits';

const HDR = 'Frame,Time,mount,dx,dy,RARawDistance,DECRawDistance,RAGuideDistance,DECGuideDistance,RADuration,RADirection,DECDuration,DECDirection,XStep,YStep,StarMass,SNR,ErrorCode';
const frame = (n: number, t: number) => `${n},${t.toFixed(3)},"Mount",0.1,0.1,0.1,0.1,0.1,0.1,10,E,10,N,,,1000,50.0,0`;

/** A guide log with: one complete and one failed calibration, a GA run, and a guiding section with lost-star frames. */
function guideLog(): string {
  const lines = [
    'PHD2 version 2.6.14, Log version 2.5. Log enabled at 2026-12-01 17:23:13',
    '',
    'Calibration Begins at 2026-12-01 18:00:00',
    'Mount = Gemini, Calibration Step = 500 ms, Calibration Distance = 25 px, Assume orthogonal axes = no',
    'Direction,Step,dx,dy,x,y,Dist',
    'West,0,0.000,0.000,100,100,0.000',
    'West,10,20.000,0.000,120,100,20.000',
    'North,0,0.000,0.000,120,100,0.000',
    'North,10,0.000,20.000,120,120,20.000',
    'Calibration complete, mount = Gemini.',
    '',
    'Calibration Begins at 2026-12-01 18:10:00',
    'Mount = Gemini, Calibration Step = 500 ms',
    'Direction,Step,dx,dy,x,y,Dist',
    'West,0,0.000,0.000,100,100,0.000',
    'West,1,0.100,0.000,100.1,100,0.100',
    'RA Calibration Failed: star did not move enough',
    '',
    'Calibration Begins at 2026-12-01 18:15:00',
    'Mount = Gemini, Calibration Step = 500 ms',
    'Direction,Step,dx,dy,x,y,Dist',
    'West,0,0.000,0.000,100,100,0.000',
    '',
    'Guiding Begins at 2026-12-01 19:00:00',
    'Mount = Gemini, connected, guiding enabled, xAngle = 0.0, xRate = 6.5, yAngle = 90.0, yRate = 7.0, parity = +/+',
    HDR,
  ];
  let t = 0;
  for (let i = 1; i <= 200; i++) {
    t += 2;
    if (i === 50 || i === 51) {
      // A DROP row plus the Mount row PHD2 writes for the same frame.
      lines.push(`${i},${t.toFixed(3)},"DROP",,,,,,,,,,,,,363767,68.75,7,"Star lost - mass changed"`);
      lines.push(`${i},${(t + 0.2).toFixed(3)},"Mount",0.000,0.000,0.041,0.000,0.041,0.000,6,W,0,,,,476591,88.96,7`);
    } else if (i === 120) {
      lines.push(`${i},${t.toFixed(3)},"DROP",,,,,,,,,,,,,452474,108.61,8,"No star found"`);
    } else {
      lines.push(frame(i, t));
    }
    if (i === 150) lines.push('INFO: Guiding parameter change, MountGuidingEnabled = false');
    if (i === 180) {
      lines.push('INFO: Guiding parameter change, MountGuidingEnabled = true');
      lines.push('INFO: GA Result - Backlash= 1340  +/-  24 ms (9.6  +/-  0.2 arc-sec)');
      lines.push('INFO: GA Result - Recommendation: Try starting with a Dec backlash compensation of 1340 ms');
    }
  }
  lines.push('Guiding Ends at 2026-12-01 19:06:40', '');
  return lines.join('\n');
}

describe('calibration outcome (parseLog)', () => {
  it('marks complete, failed and incomplete runs', () => {
    const log = parseLog(guideLog());
    expect(log.calibrations.map((c) => c.outcome)).toEqual(['complete', 'failed', 'incomplete']);
    expect(log.calibrations[1].failure).toBe('RA Calibration Failed: star did not move enough');
    expect(log.calibrations[0].failure).toBeNull();
  });
});

describe('buildNightHealth', () => {
  it('works from the guide log alone', () => {
    const h = buildNightHealth({ log: parseLog(guideLog()), scan: null });
    expect(h.hasDebug).toBe(false);
    expect(h.summary.errors).toBeNull();
    expect(h.summary.app).toBeNull();
    expect(h.summary.explained).toBeNull();
    expect(h.summary.capture).toBeNull();

    // Lost star: frames 50, 51 and 120 — each counted once although PHD2 writes two rows for 50 and 51.
    const lost = h.issues.find((i) => i.kind === 'lostStarGuiding')!;
    expect(lost.count).toBe(3);
    expect(lost.total).toBe(200);
    expect(lost.value).toBeCloseTo(1.5);
    expect(lost.severity).toBe('warning');
    expect(lost.breakdown).toEqual({ massChanged: 2, noStar: 1 });
    expect(lost.sections).toEqual([3]);

    // GA backlash above 900 ms is a problem.
    const bl = h.issues.find((i) => i.kind === 'backlash')!;
    expect(bl.value).toBe(1340);
    expect(bl.severity).toBe('problem');
    expect(h.activity.some((a) => a.kind === 'ga')).toBe(true);

    expect(h.issues.find((i) => i.kind === 'calibrationFailed')!.severity).toBe('problem');
    expect(h.issues.find((i) => i.kind === 'calibrationIncomplete')!.count).toBe(1);
    const cal = h.issues.find((i) => i.kind === 'calibration')!;
    expect([cal.count, cal.total]).toEqual([1, 3]);
    expect(cal.value).toBeCloseTo(0, 5); // the complete run is perfectly orthogonal
    expect(h.summary.calibration).toMatchObject({ completed: 1, total: 3, severity: 'problem' });

    // Problems first, info last.
    const sev = h.issues.map((i) => i.severity);
    expect(sev).toEqual([...sev].sort((a, b) => ['problem', 'warning', 'info'].indexOf(a) - ['problem', 'warning', 'info'].indexOf(b)));
    expect(h.problems).toBe(2);
  });

  it('adds debug-log errors, alerts, refused requests and explained lines', () => {
    const log = parseLog(guideLog());
    const debug = [
      '18:00:00.000 00.000 1 PHD2 version 2.6.14 begins execution with:',
      '18:10:30.000 00.000 1 Alert: RA Calibration Failed: star did not move enough',
      '18:10:30.100 00.000 1 Error thrown from C:\\src\\scope.cpp:1255->RA calibration failed',
      '18:10:30.150 00.000 1 Error thrown from C:\\src\\guider.cpp:1429->Calibration failed',
      '19:01:00.000 00.000 1 Error thrown from C:\\src\\scope_ascom.cpp:649->ASCOM Scope: scope is still moving after 1 second',
      '19:01:00.001 00.000 1 Alert: PulseGuide command to mount has failed - guiding is likely to be ineffective.',
      '19:02:00.000 00.000 1 Stop button clicked',
      '19:02:01.000 00.000 1 Error thrown from C:\\src\\worker_thread.cpp:195->Capture failed',
      '19:02:01.050 00.000 1 Error thrown from C:\\src\\myframe_events.cpp:557->Error reported capturing image',
      '19:03:00.000 00.000 1 evsrv: cli A request: {"method":"dither","id":7}',
      '19:03:00.001 00.000 1 evsrv: cli A response: {"jsonrpc":"2.0","error":{"code":1,"message":"cannot dither if not guiding"},"id":7}',
    ].join('\n');
    const h = computeNightHealth(log, debug);
    expect(h.hasDebug).toBe(true);

    const pg = h.issues.find((i) => i.kind === 'pulseGuideFailed')!;
    expect(pg.severity).toBe('problem');
    expect(pg.alert).toMatch(/^PulseGuide command/);
    expect(pg.sections).toEqual([3]);
    expect(pg.occurrences[0].lines.map((l) => l.line)).toEqual([5, 6]);

    // The failed calibration takes its debug lines instead of appearing twice.
    const cf = h.issues.filter((i) => i.kind === 'calibrationFailed');
    expect(cf).toHaveLength(1);
    expect(cf[0].occurrences[0].lines.length).toBe(3);
    expect(h.issues.some((i) => i.category === 'error' && /calibration/i.test(i.label ?? ''))).toBe(false);

    expect(h.issues.find((i) => i.kind === 'appRefused')!.label).toBe('dither: cannot dither if not guiding');
    expect(h.issues.find((i) => i.kind === 'explained')!.breakdown).toEqual({ stop: 1 });
    expect(h.summary.errors).toMatchObject({ count: 1, severity: 'problem' });
    expect(h.summary.app).toEqual({ refused: 1, severity: 'warning' });

    // Capture errors: their own category, a warning, with the throw before them for context.
    const cap = h.issues.find((i) => i.kind === 'captureError')!;
    expect(cap).toMatchObject({ category: 'capture', severity: 'warning', count: 1, breakdown: { stop: 1 }, sections: [3] });
    expect(cap.occurrences[0].lines.map((l) => l.line)).toEqual([8, 9]);
    expect(h.summary.capture).toEqual({ count: 1, severity: 'warning' });
    // …and no longer counted as an explained line.
    expect(h.issues.find((i) => i.kind === 'explained')!.count).toBe(1);
  });

  it('places debug times on the guide log clock', () => {
    const log = parseLog(guideLog());
    const s = scanDebugLog('19:01:00.000 00.000 1 Error thrown from C:\\src\\scope_ascom.cpp:649->ASCOM Scope: scope is still moving after 1 second', 0);
    expect(s.errors).toHaveLength(1);
    const h = computeNightHealth(log, '18:00:00.000 00.000 1 begins execution\n19:01:00.000 00.000 1 Error thrown from C:\\src\\scope_ascom.cpp:649->ASCOM Scope: scope is still moving after 1 second');
    const pg = h.issues.find((i) => i.kind === 'pulseGuideFailed')!;
    expect(new Date(pg.firstMs!).toISOString()).toBe('2026-12-01T19:01:00.000Z');
  });
});

describe('limits', () => {
  it('applies the agreed thresholds', () => {
    expect([400, 401, 900, 901].map(backlashSeverity)).toEqual(['info', 'warning', 'warning', 'problem']);
    expect([10, 10.1].map(orthoSeverity)).toEqual(['info', 'warning']);
    expect([0.9, 1, 5, 5.1].map(lostStarSeverity)).toEqual(['info', 'warning', 'warning', 'problem']);
  });
});
