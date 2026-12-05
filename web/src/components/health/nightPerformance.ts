import { calcRms } from '../../parser/stats';
import { toWallClockMs } from '../../parser/debugTimestamps';
import type { GuideLog, GuideSession } from '../../parser/types';
import type { LiveMask } from '../sectionRms';
import { aspectRatioMetric, type Band } from '../guidingMetric';

/**
 * Night performance: guiding RMS across every guide section of the night, for
 * the Night health Performance tab.
 *
 * Each section's RMS uses the exclusions in force for it (`liveMasks`: the
 * user's own edits once viewed, else the default settling mask), with the
 * Guiding Assistant's frames (guide output off) dropped too. A section is left
 * out when it has under 30 s of guiding, is a Guiding Assistant run, or has no
 * frames left (RMS 0). Calibrations are separate sections, so never counted.
 *
 * Values are in arc-sec when `arcsec`, else guide-camera pixels. Times are
 * wall-clock ms (`toWallClockMs`), like the rest of Night health.
 */

/** Sections shorter than this much guiding are left out. */
export const MIN_GUIDED_SEC = 30;
/** Width of a time block in the "per 10 min" view. */
export const BIN_MS = 10 * 60_000;
/** A time block needs this many frames to be shown. */
export const MIN_BIN_FRAMES = 5;
/** Width (one sigma) of the smoothed trend's Gaussian kernel. */
export const SMOOTH_SIGMA_MS = 40 * 60_000;

export type LeftOut = 'short' | 'ga' | 'zero';

export interface PerfSection {
  /** 1-based position in the log's section list (calibrations included), as the sidebar numbers it. */
  sectionNo: number;
  sessionIdx: number;
  startMs: number;
  endMs: number;
  /** Seconds from the first to the last frame with guide output on. */
  guidedSec: number;
  /** Frames the RMS is computed from. */
  frames: number;
  ra: number;
  dec: number;
  total: number;
  /** The user's own exclusions differ from the default ones. */
  edited: boolean;
  /** Why the section is left out of the night's RMS, or null when it counts. */
  leftOut: LeftOut | null;
}

/** One time block of the "per 10 min" view; frames pooled about each section's own mean. */
export interface PerfBin {
  startMs: number;
  endMs: number;
  frames: number;
  ra: number;
  dec: number;
  total: number;
}

export interface NightPerformance {
  /** Every guide section with a start time, in time order. */
  sections: PerfSection[];
  /** The sections that count. */
  counted: PerfSection[];
  bins: PerfBin[];
  /** Whole-night RMS, frame-weighted across the counted sections. */
  ra: number;
  dec: number;
  total: number;
  best: PerfSection;
  worst: PerfSection;
  /** Seconds of guiding in the counted sections. */
  guidedSec: number;
  /** Seconds of guiding in every guide section, counted or not. */
  guidedAllSec: number;
  /** Plain (unweighted) average and median of the counted sections' RMS. */
  mean: AxisRms;
  median: AxisRms;
  /** How much worse one axis guides than the other, night-wide. */
  balance: Balance;
  /** Robust straight-line fit of the sections' Total RMS over time (null with fewer than two). */
  trend: LinearFit | null;
  calibrationsMs: number[];
  /** Times the mount changed pier side between two sections. */
  flipsMs: number[];
  startMs: number;
  endMs: number;
  leftOut: Record<LeftOut, number> & { calibrations: number };
}

export interface AxisRms { ra: number; dec: number; total: number }

/**
 * RA vs Dec: the worse axis's RMS ÷ the better one's (the section stats'
 * Aspect Ratio, with the same bands: ≤ 1.2 round, ≤ 1.6 slight, above that
 * elongated stars are likely, along the worse axis).
 */
export interface Balance {
  /** ≥ 1; null when an axis has no error to compare (RMS 0). */
  ratio: number | null;
  worse: 'ra' | 'dec';
  band: Band;
  /** Counted sections where RA / Dec was the worse axis. */
  raWorse: number;
  decWorse: number;
  /** Section numbers of the counted sections whose own ratio is in the red band. */
  elongated: number[];
}

export interface TrendPoint { t: number; v: number; w: number }

export interface LinearFit {
  /** Change per hour. */
  slopePerHour: number;
  at: (ms: number) => number;
}

/** Weighted least-squares straight line through the points; null if it can't be fitted. */
export function linearFit(points: TrendPoint[]): LinearFit | null {
  const sw = points.reduce((a, p) => a + p.w, 0);
  if (points.length < 2 || sw <= 0) return null;
  const H = 3_600_000;
  const mx = points.reduce((a, p) => a + p.w * (p.t / H), 0) / sw;
  const my = points.reduce((a, p) => a + p.w * p.v, 0) / sw;
  let sxx = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += p.w * (p.t / H - mx) ** 2;
    sxy += p.w * (p.t / H - mx) * (p.v - my);
  }
  if (sxx <= 0) return null;
  const b = sxy / sxx;
  return { slopePerHour: b, at: (ms) => my + b * (ms / H - mx) };
}

const median = (a: number[]): number => {
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Tukey bisquare tuning constant (95% efficiency on clean data). */
const BISQUARE_C = 4.685;

/**
 * A straight line that a few bad sections can't drag: a Theil–Sen start (the
 * median of the slopes between every pair of points, each point counted once,
 * so one long bad section is still one vote), then refined by least squares
 * weighted by frames × Tukey bisquare, which gives zero weight to points far
 * off the line (more than ~4.7 robust standard deviations). Falls back to the
 * plain weighted fit with fewer than three points.
 */
export function robustFit(points: TrendPoint[]): LinearFit | null {
  const pts = points.filter((p) => p.w > 0);
  if (pts.length < 3) return linearFit(pts);
  const H = 3_600_000;
  const slopes: number[] = [];
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = (pts[j].t - pts[i].t) / H;
      if (dx !== 0) slopes.push((pts[j].v - pts[i].v) / dx);
    }
  }
  if (slopes.length === 0) return null;
  let b = median(slopes);
  let a = median(pts.map((p) => p.v - b * (p.t / H)));
  for (let iter = 0; iter < 20; iter++) {
    const r = pts.map((p) => p.v - (a + b * (p.t / H)));
    const scale = 1.4826 * median(r.map(Math.abs));
    if (scale < 1e-12) break; // the points sit on the line
    const reweighted = pts.map((p, k) => {
      const u = r[k] / (BISQUARE_C * scale);
      return { ...p, w: Math.abs(u) < 1 ? p.w * (1 - u * u) ** 2 : 0 };
    });
    const f = linearFit(reweighted);
    if (!f) break;
    const nb = f.slopePerHour;
    const na = f.at(0);
    const done = Math.abs(nb - b) < 1e-9 && Math.abs(na - a) < 1e-9;
    b = nb;
    a = na;
    if (done) break;
  }
  return { slopePerHour: b, at: (ms) => a + b * (ms / H) };
}

/** Gaussian-weighted moving average of the points, sampled at `n + 1` times from t0 to t1. */
export function smoothTrend(
  points: TrendPoint[], t0: number, t1: number, sigmaMs = SMOOTH_SIGMA_MS, n = 80,
): [number, number][] {
  const out: [number, number][] = [];
  if (points.length === 0 || t1 <= t0) return out;
  for (let k = 0; k <= n; k++) {
    const t = t0 + ((t1 - t0) * k) / n;
    let sw = 0;
    let sv = 0;
    for (const p of points) {
      const w = p.w * Math.exp(-0.5 * ((p.t - t) / sigmaMs) ** 2);
      sw += w;
      sv += w * p.v;
    }
    if (sw > 1e-9) out.push([t, sv / sw]);
  }
  return out;
}

/** Seconds from the first to the last frame with guide output on. */
function guidedSpan(s: GuideSession): number {
  let first = -1;
  let last = -1;
  for (let i = 0; i < s.entries.length; i++) {
    if (!s.entries[i].guiding) continue;
    if (first < 0) first = i;
    last = i;
  }
  return first < 0 ? 0 : s.entries[last].dt - s.entries[first].dt;
}

/** The section's mask plus every Guiding Assistant (guide output off) frame. */
function withoutGa(s: GuideSession, mask: Uint8Array): { mask: Uint8Array; gaFrames: number } {
  const out = new Uint8Array(s.entries.length);
  let gaFrames = 0;
  for (let i = 0; i < s.entries.length; i++) {
    const ga = !s.entries[i].guiding;
    if (ga) gaFrames++;
    out[i] = ga || mask[i] === 1 ? 1 : 0;
  }
  return { mask: out, gaFrames };
}

const rmsAbout = (sq: number, n: number) => (n > 0 ? Math.sqrt(sq / n) : 0);

const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

/** The night's RA vs Dec balance, plus how the counted sections split. */
export function balanceOf(ra: number, dec: number, counted: PerfSection[]): Balance {
  const ratio = aspectRatioMetric.compute(ra, dec);
  let raWorse = 0;
  let decWorse = 0;
  const elongated: number[] = [];
  for (const s of counted) {
    if (s.ra > s.dec) raWorse++;
    else if (s.dec > s.ra) decWorse++;
    const r = aspectRatioMetric.compute(s.ra, s.dec);
    if (r != null && aspectRatioMetric.band(r) === 'red') elongated.push(s.sectionNo);
  }
  return {
    ratio,
    worse: dec > ra ? 'dec' : 'ra',
    band: ratio == null ? 'green' : aspectRatioMetric.band(ratio),
    raWorse,
    decWorse,
    elongated,
  };
}

export function computeNightPerformance(
  log: GuideLog, masks: LiveMask[], arcsec: boolean,
): NightPerformance | null {
  const sectionNo = new Map<number, number>();
  log.sections.forEach((loc, k) => { if (loc.type === 'GUIDING') sectionNo.set(loc.idx, k + 1); });

  const sections: PerfSection[] = [];
  const effMasks = new Map<number, Uint8Array>();
  log.sessions.forEach((s, i) => {
    if (s.startsMs == null || !masks[i]) return;
    const { mask, gaFrames } = withoutGa(s, masks[i].mask);
    const r = calcRms(s, mask);
    const k = arcsec ? s.pixelScale : 1;
    const guidedSec = guidedSpan(s);
    const startMs = toWallClockMs(s.startsMs);
    let leftOut: LeftOut | null = null;
    if (gaFrames > 0 && guidedSec < MIN_GUIDED_SEC) leftOut = 'ga';
    else if (s.duration < MIN_GUIDED_SEC || guidedSec < MIN_GUIDED_SEC) leftOut = 'short';
    else if (r.rmsTotal === 0) leftOut = 'zero';
    effMasks.set(i, mask);
    sections.push({
      sectionNo: sectionNo.get(i) ?? i + 1,
      sessionIdx: i,
      startMs,
      endMs: startMs + s.duration * 1000,
      guidedSec,
      frames: r.includedCount,
      ra: r.rmsRa * k,
      dec: r.rmsDec * k,
      total: r.rmsTotal * k,
      edited: masks[i].edited,
      leftOut,
    });
  });
  sections.sort((a, b) => a.startMs - b.startMs);
  const counted = sections.filter((s) => s.leftOut === null);
  if (counted.length === 0) return null;

  const W = counted.reduce((a, s) => a + s.frames, 0);
  const ra = Math.sqrt(counted.reduce((a, s) => a + s.frames * s.ra * s.ra, 0) / W);
  const dec = Math.sqrt(counted.reduce((a, s) => a + s.frames * s.dec * s.dec, 0) / W);
  const byTotal = [...counted].sort((a, b) => a.total - b.total);

  const calibrationsMs = log.calibrations
    .filter((c) => c.startsMs != null)
    .map((c) => toWallClockMs(c.startsMs!));
  const flipsMs: number[] = [];
  const timed = log.sessions
    .filter((s) => s.startsMs != null)
    .sort((a, b) => a.startsMs! - b.startsMs!);
  for (let i = 1; i < timed.length; i++) {
    const a = timed[i - 1].pierSide;
    const b = timed[i].pierSide;
    if (a && b && a !== b) flipsMs.push(toWallClockMs(timed[i].startsMs!));
  }

  const startMs = Math.min(...sections.map((s) => s.startMs), ...calibrationsMs);
  const endMs = Math.max(...sections.map((s) => s.endMs));
  const count = (r: LeftOut) => sections.filter((s) => s.leftOut === r).length;

  return {
    sections,
    counted,
    bins: timeBins(log, counted, effMasks, arcsec),
    ra,
    dec,
    total: Math.hypot(ra, dec),
    best: byTotal[0],
    worst: byTotal[byTotal.length - 1],
    guidedSec: counted.reduce((a, s) => a + s.guidedSec, 0),
    guidedAllSec: sections.reduce((a, s) => a + s.guidedSec, 0),
    mean: {
      ra: avg(counted.map((s) => s.ra)),
      dec: avg(counted.map((s) => s.dec)),
      total: avg(counted.map((s) => s.total)),
    },
    median: {
      ra: median(counted.map((s) => s.ra)),
      dec: median(counted.map((s) => s.dec)),
      total: median(counted.map((s) => s.total)),
    },
    balance: balanceOf(ra, dec, counted),
    trend: robustFit(counted.map((s) => ({ t: (s.startMs + s.endMs) / 2, v: s.total, w: s.frames }))),
    calibrationsMs,
    flipsMs,
    startMs,
    endMs,
    leftOut: { short: count('short'), ga: count('ga'), zero: count('zero'), calibrations: log.calibrations.length },
  };
}

/**
 * The counted sections' frames in 10-minute blocks of clock time. Within a
 * block each section's frames are taken about that section's own mean (as the
 * section RMS is), then pooled, so a block spanning two targets isn't inflated
 * by their different offsets.
 */
function timeBins(
  log: GuideLog, counted: PerfSection[], masks: Map<number, Uint8Array>, arcsec: boolean,
): PerfBin[] {
  // block → section → [n, ΣRA, ΣDec, ΣRA², ΣDec²]
  const blocks = new Map<number, Map<number, number[]>>();
  for (const sec of counted) {
    const s = log.sessions[sec.sessionIdx];
    const mask = masks.get(sec.sessionIdx)!;
    const k = arcsec ? s.pixelScale : 1;
    s.entries.forEach((e, i) => {
      if (!e.included || mask[i] === 1) return;
      const b = Math.floor((sec.startMs + e.dt * 1000) / BIN_MS);
      let chunks = blocks.get(b);
      if (!chunks) blocks.set(b, (chunks = new Map()));
      let c = chunks.get(sec.sessionIdx);
      if (!c) chunks.set(sec.sessionIdx, (c = [0, 0, 0, 0, 0]));
      const r = e.raraw * k;
      const d = e.decraw * k;
      c[0]++; c[1] += r; c[2] += d; c[3] += r * r; c[4] += d * d;
    });
  }
  const bins: PerfBin[] = [];
  for (const [b, chunks] of [...blocks.entries()].sort((x, y) => x[0] - y[0])) {
    let n = 0;
    let sqRa = 0;
    let sqDec = 0;
    for (const [m, sr, sd, srr, sdd] of chunks.values()) {
      n += m;
      sqRa += srr - (sr * sr) / m;
      sqDec += sdd - (sd * sd) / m;
    }
    if (n < MIN_BIN_FRAMES) continue;
    const ra = rmsAbout(Math.max(0, sqRa), n);
    const dec = rmsAbout(Math.max(0, sqDec), n);
    bins.push({ startMs: b * BIN_MS, endMs: (b + 1) * BIN_MS, frames: n, ra, dec, total: Math.hypot(ra, dec) });
  }
  return bins;
}
