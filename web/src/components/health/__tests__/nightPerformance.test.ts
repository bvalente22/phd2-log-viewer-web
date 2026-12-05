import { describe, it, expect } from 'vitest';
import {
  BIN_MS, computeNightPerformance, linearFit, robustFit, smoothTrend,
} from '../nightPerformance';
import { defaultMasks, liveMasks } from '../../sectionRms';
import { calcRms } from '../../../parser/stats';
import { toWallClockMs as wall } from '../../../parser/debugTimestamps';
import {
  newCalibration, newGuideLog, newGuideSession, type GuideLog, type GuideSession,
} from '../../../parser/types';

const T0 = Date.UTC(2026, 9, 18, 22, 0, 0);

/** A section of `n` frames `step` s apart whose RA alternates ±amp px (RMS = amp). */
function session(startMs: number, n: number, amp: number, opts: {
  step?: number; ga?: number; pier?: string; scale?: number; dec?: number;
} = {}): GuideSession {
  const step = opts.step ?? 2;
  const s = newGuideSession('2026-10-18');
  s.startsMs = startMs;
  s.pixelScale = opts.scale ?? 2;
  s.pierSide = opts.pier ?? 'West';
  s.entries = Array.from({ length: n }, (_, i) => {
    const ra = i % 2 === 0 ? amp : -amp;
    return {
      frame: i + 1, dt: i * step, mount: 'MOUNT' as const, included: true,
      // The first `ga` frames are a Guiding Assistant run (guide output off), with a big swing.
      guiding: i >= (opts.ga ?? 0),
      dx: ra, dy: 0, raraw: i < (opts.ga ?? 0) ? ra * 20 : ra, decraw: (i % 2 === 0 ? 1 : -1) * (opts.dec ?? 0), raguide: 0, decguide: 0,
      radur: 0, decdur: 0, mass: 0, snr: 0, err: 0, info: '',
    };
  });
  s.duration = (n - 1) * step;
  return s;
}

function logOf(sessions: GuideSession[], calStarts: number[] = []): GuideLog {
  const log = newGuideLog();
  log.sessions = sessions;
  log.calibrations = calStarts.map((t) => { const c = newCalibration('2026-10-18'); c.startsMs = t; return c; });
  // Calibrations first, then the guide sections, as a log lists them.
  log.sections = [
    ...calStarts.map((_, idx) => ({ type: 'CALIBRATION' as const, idx })),
    ...sessions.map((_, idx) => ({ type: 'GUIDING' as const, idx })),
  ];
  return log;
}

const perf = (log: GuideLog, arcsec = true, exclusions = new Map<number, Uint8Array>()) =>
  computeNightPerformance(log, liveMasks(log.sessions, exclusions, defaultMasks(log.sessions)), arcsec);

describe('computeNightPerformance', () => {
  it('counts each section with its own RMS, in arc-sec or px', () => {
    const log = logOf([session(T0, 100, 1), session(T0 + 3_600_000, 100, 2)]);
    const p = perf(log)!;
    expect(p.counted.map((s) => s.total)).toEqual([2, 4]); // px × scale 2
    expect(perf(log, false)!.counted.map((s) => s.total)).toEqual([1, 2]);
    expect(p.best.sessionIdx).toBe(0);
    expect(p.worst.sessionIdx).toBe(1);
  });

  it('pools the whole night frame-weighted', () => {
    const log = logOf([session(T0, 300, 1), session(T0 + 3_600_000, 100, 3)]);
    const p = perf(log, false)!;
    expect(p.ra).toBeCloseTo(Math.sqrt((300 * 1 + 100 * 9) / 400));
    expect(p.dec).toBe(0);
    expect(p.total).toBeCloseTo(p.ra);
  });

  it('leaves out short sections, Guiding Assistant runs and sections with no frames left', () => {
    const empty = session(T0 + 3 * 3_600_000, 40, 1);
    const log = logOf([
      session(T0, 100, 1),
      session(T0 + 3_600_000, 10, 1), // 18 s
      session(T0 + 2 * 3_600_000, 100, 1, { ga: 95 }), // a GA run, 8 s guided after it
      empty,
    ], [T0 - 600_000]);
    const allOut = new Map([[3, new Uint8Array(empty.entries.length).fill(1)]]);
    const p = perf(log, true, allOut)!;
    expect(p.sections.map((s) => s.leftOut)).toEqual([null, 'short', 'ga', 'zero']);
    expect(p.counted).toHaveLength(1);
    expect(p.leftOut).toEqual({ short: 1, ga: 1, zero: 1, calibrations: 1 });
    expect(p.startMs).toBe(wall(T0 - 600_000)); // the calibration starts the night
  });

  it('drops Guiding Assistant frames from a section that also guided', () => {
    const s = session(T0, 200, 1, { ga: 50 });
    const p = perf(logOf([s]), false)!;
    expect(p.counted[0].frames).toBe(150);
    expect(p.counted[0].total).toBeCloseTo(1);
    expect(calcRms(s).rmsTotal).toBeGreaterThan(5); // the GA swing, had it counted
  });

  it("uses the user's own exclusions and flags the section as edited", () => {
    const s = session(T0, 100, 1);
    // Exclude every other frame: only the +1 px frames remain → RMS about the mean is 0 → left out.
    const mask = new Uint8Array(100).map((_, i) => (i % 2 ? 1 : 0));
    const log = logOf([s, session(T0 + 3_600_000, 100, 1)]);
    const p = perf(log, true, new Map([[0, mask]]))!;
    expect(p.sections[0].edited).toBe(true);
    expect(p.sections[0].leftOut).toBe('zero');
    expect(p.sections[1].edited).toBe(false);
  });

  it('numbers sections as the sidebar does, calibrations included', () => {
    const p = perf(logOf([session(T0, 100, 1), session(T0 + 3_600_000, 100, 1)], [T0 - 60_000]))!;
    expect(p.sections.map((s) => s.sectionNo)).toEqual([2, 3]);
  });

  it('marks pier-side changes between sections', () => {
    const log = logOf([
      session(T0, 100, 1, { pier: 'East' }),
      session(T0 + 3_600_000, 100, 1, { pier: 'West' }),
      session(T0 + 7_200_000, 100, 1, { pier: 'West' }),
    ]);
    expect(perf(log)!.flipsMs).toEqual([wall(T0 + 3_600_000)]);
  });

  it('fits the trend of Total RMS over the night', () => {
    const log = logOf([0, 1, 2, 3].map((h) => session(T0 + h * 3_600_000, 100, 1 + h)));
    const p = perf(log, false)!;
    expect(p.trend!.slopePerHour).toBeCloseTo(1, 2);
  });

  it('splits frames into 10-minute blocks, each section about its own mean', () => {
    // Frames every 10 s; RA ±1 px around an offset that differs by section. The
    // block 20–30 min holds the end of one section and the start of the other.
    const a = session(T0, 150, 1, { step: 10 });
    const b = session(T0 + 1_500_000, 180, 1, { step: 10 });
    b.entries.forEach((e) => { e.raraw += 50; });
    const p = perf(logOf([a, b]), false)!;
    expect(p.bins).toHaveLength(6);
    expect(p.bins[0].startMs).toBe(wall(T0));
    expect(p.bins[0].endMs - p.bins[0].startMs).toBe(BIN_MS);
    for (const bin of p.bins) expect(bin.total).toBeCloseTo(1, 1);
  });

  it('returns null when no section counts', () => {
    expect(perf(logOf([session(T0, 5, 1)]))).toBeNull();
    expect(perf(logOf([]))).toBeNull();
  });
});

describe('trend helpers', () => {
  it('linearFit weights points and needs two distinct times', () => {
    const H = 3_600_000;
    const f = linearFit([{ t: 0, v: 1, w: 1 }, { t: H, v: 2, w: 1 }, { t: 2 * H, v: 9, w: 0 }])!;
    expect(f.slopePerHour).toBeCloseTo(1);
    expect(f.at(2 * H)).toBeCloseTo(3);
    expect(linearFit([{ t: 0, v: 1, w: 1 }])).toBeNull();
    expect(linearFit([{ t: 5, v: 1, w: 1 }, { t: 5, v: 2, w: 1 }])).toBeNull();
  });

  it('robustFit ignores one heavy outlier that drags the least-squares line', () => {
    const H = 3_600_000;
    // 0.5″ rising 0.05″/h with a little noise, except one long, bad hour at 3.4″.
    const pts = Array.from({ length: 10 }, (_, h) => ({
      t: h * H, v: 0.5 + 0.05 * h + (h % 2 ? 0.02 : -0.02), w: 500,
    }));
    pts[1] = { t: H, v: 3.4, w: 1000 };
    expect(linearFit(pts)!.slopePerHour).toBeLessThan(-0.05); // dragged downhill
    const f = robustFit(pts)!;
    expect(f.slopePerHour).toBeCloseTo(0.05, 2);
    expect(f.at(5 * H)).toBeCloseTo(0.75, 1);
  });

  it('robustFit matches the weighted fit on clean data, and handles small inputs', () => {
    const H = 3_600_000;
    const pts = [0, 1, 2, 3, 4].map((h) => ({ t: h * H, v: 1 + 0.1 * h, w: 10 + h }));
    expect(robustFit(pts)!.slopePerHour).toBeCloseTo(0.1, 6);
    expect(robustFit(pts.slice(0, 2))!.slopePerHour).toBeCloseTo(0.1, 6);
    expect(robustFit(pts.slice(0, 1))).toBeNull();
    expect(robustFit([0, 0, 0].map(() => ({ t: H, v: 1, w: 1 })))).toBeNull();
  });

  it('smoothTrend stays flat on flat data and spans t0 → t1', () => {
    const pts = [0, 1, 2, 3].map((h) => ({ t: h * 3_600_000, v: 0.7, w: 10 }));
    const s = smoothTrend(pts, 0, 3 * 3_600_000, undefined, 10);
    expect(s).toHaveLength(11);
    expect(s[0][0]).toBe(0);
    expect(s[10][0]).toBe(3 * 3_600_000);
    for (const [, v] of s) expect(v).toBeCloseTo(0.7);
  });
});

describe('night statistics', () => {
  it('adds up guiding time for every section, counted or not', () => {
    // 100 frames 2 s apart = 198 s guided; the 10-frame section (18 s) is too short to count.
    const log = logOf([session(T0, 100, 1), session(T0 + 600_000, 10, 1), session(T0 + 1_200_000, 100, 1)]);
    const p = perf(log)!;
    expect(p.guidedSec).toBe(396);
    expect(p.guidedAllSec).toBe(414);
  });

  it('gives the plain average and median of the counted sections', () => {
    const log = logOf([session(T0, 100, 1), session(T0 + 600_000, 100, 2), session(T0 + 1_200_000, 100, 6)]);
    const p = perf(log, false)!;
    expect(p.mean.total).toBeCloseTo(3);
    expect(p.median.total).toBeCloseTo(2);
    expect(p.mean.ra).toBeCloseTo(3);
    expect(p.median.dec).toBe(0);
  });

  it('rates the RA vs Dec balance with the Aspect Ratio bands', () => {
    // RA 1, Dec 1.1 → round; RA 1, Dec 1.5 → slight; RA 1, Dec 2 → elongated.
    const round = perf(logOf([session(T0, 100, 1, { dec: 1.1 })]), false)!.balance;
    expect(round.ratio).toBeCloseTo(1.1);
    expect(round.band).toBe('green');
    expect(round.worse).toBe('dec');
    const slight = perf(logOf([session(T0, 100, 1, { dec: 1.5 })]), false)!.balance;
    expect(slight.band).toBe('yellow');
    const log = logOf([
      session(T0, 100, 2, { dec: 1 }),
      session(T0 + 600_000, 100, 1, { dec: 3 }),
      session(T0 + 1_200_000, 100, 1, { dec: 3 }),
    ]);
    const b = perf(log, false)!.balance;
    expect(b.worse).toBe('dec');
    expect(b.decWorse).toBe(2);
    expect(b.raWorse).toBe(1);
    expect(b.elongated).toEqual([1, 2, 3]); // 2×, 3× and 3×
    expect(b.ratio).toBeCloseTo(Math.sqrt(19 / 6)); // night: RA √2, Dec √(19/3) → 1.78
    expect(b.band).toBe('red');
  });

  it('has no ratio when an axis has no error', () => {
    const b = perf(logOf([session(T0, 100, 1)]))!.balance;
    expect(b.ratio).toBeNull();
    expect(b.band).toBe('green');
  });
});
