import type { GuideLog } from '../types';
import { starWasFound } from '../tokens';
import { toWallClockMs } from '../debugTimestamps';
import { extractGAResults } from '../gaResults';
import { calibrationOrthoDeg } from '../calibrationFit';
import type { DebugErrorEvent, DebugLine, DebugScan, ErrorKey } from './debugScan';
import {
  DOCS, backlashSeverity, lostStarSeverity, orthoSeverity, LIMITS,
} from './limits';
import type {
  ActivitySpan, Category, HealthIssue, IssueKind, NightHealth, Occurrence, Severity,
} from './types';

export interface BacklashMeasurement {
  /** Wall ms. */
  tMs: number;
  ms: number;
  source: 'ga' | 'blt';
}

export interface HealthInputs {
  log: GuideLog;
  /** Debug-log scan, or null when no debug log is available. */
  scan: DebugScan | null;
  /** Backlash-tool runs found in the debug log (already in wall ms). */
  blt?: BacklashMeasurement[];
}

const SEVERITY_ORDER: Record<Severity, number> = { problem: 0, warning: 1, info: 2 };
const CATEGORY_ORDER: Record<Category, number> = { error: 0, capture: 1, setup: 2, lostStar: 3, app: 4, explained: 5 };
/** Cap on stored occurrences per issue (counts stay exact). */
const MAX_OCCURRENCES = 50;
/** Explained lines closer than this belong to one cluster on the timeline. */
const CLUSTER_MS = 60_000;

const ERROR_KIND: Record<Exclude<ErrorKey, 'calibration'>, IssueKind> = {
  pulseGuide: 'pulseGuideFailed',
  connect: 'connectFailed',
  camera: 'cameraFailed',
  slewing: 'slewing',
  starSelect: 'starSelectFailed',
  other: 'otherError',
};

const LOST_REASON_OF = (info: string): string => {
  if (/mass changed/i.test(info)) return 'massChanged';
  if (/low SNR/i.test(info)) return 'lowSnr';
  if (/low HFD/i.test(info)) return 'lowHfd';
  if (/low mass/i.test(info)) return 'lowMass';
  if (/no star/i.test(info)) return 'noStar';
  return 'other';
};

const GA_BACKLASH = /Backlash=\s*([\d.]+)\s*\+\/-\s*([\d.]+)\s*ms/;
/** A BLT sequence this close to a GA result is the GA's own measurement. */
const GA_BLT_SAME_RUN_MS = 10 * 60_000;

interface SectionSpan { section: number; type: 'GUIDING' | 'CALIBRATION'; startMs: number; endMs: number }

function sectionSpans(log: GuideLog): SectionSpan[] {
  const spans: SectionSpan[] = [];
  const starts = log.sections.map((loc) => {
    const ms = loc.type === 'GUIDING' ? log.sessions[loc.idx].startsMs : log.calibrations[loc.idx].startsMs;
    return ms == null ? null : toWallClockMs(ms);
  });
  log.sections.forEach((loc, i) => {
    const start = starts[i];
    if (start == null) return;
    let end: number;
    if (loc.type === 'GUIDING') {
      end = start + log.sessions[loc.idx].duration * 1000;
    } else {
      // Calibration steps carry no times: run until the next section, capped.
      const next = starts.slice(i + 1).find((s) => s != null) ?? null;
      end = next != null ? Math.min(next, start + 20 * 60_000) : start + 5 * 60_000;
    }
    spans.push({ section: i, type: loc.type, startMs: start, endMs: Math.max(end, start) });
  });
  return spans;
}

const sectionAt = (spans: SectionSpan[], tMs: number | null, slackMs = 2_000): number | null => {
  if (tMs == null) return null;
  for (const s of spans) if (tMs >= s.startMs - slackMs && tMs <= s.endMs + slackMs) return s.section;
  return null;
};

function perMinute(times: number[]): { tMs: number; n: number }[] {
  const m = new Map<number, number>();
  for (const t of times) {
    const k = Math.floor(t / 60_000) * 60_000;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return [...m.entries()].sort((a, b) => a[0] - b[0]).map(([tMs, n]) => ({ tMs, n }));
}

function makeIssue(
  id: string, kind: IssueKind, category: Category, severity: Severity,
  occurrences: Occurrence[], extra: Partial<HealthIssue> = {},
): HealthIssue {
  const times = occurrences.map((o) => o.tMs).filter((t): t is number => t != null).sort((a, b) => a - b);
  const sectionCounts: Record<number, number> = {};
  for (const o of occurrences) if (o.section != null) sectionCounts[o.section] = (sectionCounts[o.section] ?? 0) + 1;
  const sections = Object.keys(sectionCounts).map(Number).sort((a, b) => a - b);
  return {
    id, kind, category, severity,
    label: null, device: null,
    count: occurrences.length, value: null, total: null,
    times, bins: null,
    firstMs: times[0] ?? null, lastMs: times.at(-1) ?? null,
    sections, sectionCounts, alert: null, breakdown: null,
    occurrences: occurrences.slice(0, MAX_OCCURRENCES),
    doc: DOCS[kind],
    ...extra,
  };
}

const errorLines = (ev: DebugErrorEvent): DebugLine[] => {
  const lines = [ev.root, ...ev.follow];
  if (ev.alert) lines.push(ev.alert);
  return lines.sort((a, b) => a.line - b.line);
};

export function buildNightHealth({ log, scan, blt = [] }: HealthInputs): NightHealth {
  const spans = sectionSpans(log);
  const issues: HealthIssue[] = [];
  const activity: ActivitySpan[] = spans.map((s) => ({
    kind: s.type === 'GUIDING' ? 'guide' : 'cal', startMs: s.startMs, endMs: s.endMs, section: s.section,
  }));

  // ---- Guide log: lost star while guiding, GA runs, GA backlash -------------------------------
  const lostTimes: number[] = [];
  const lostReasons: Record<string, number> = {};
  const lostOcc: Occurrence[] = [];
  let totalFrames = 0;
  const backlash: { tMs: number; ms: number; section: number | null }[] = [];
  log.sections.forEach((loc, sectionIdx) => {
    if (loc.type !== 'GUIDING') return;
    const s = log.sessions[loc.idx];
    const base = s.startsMs == null ? null : toWallClockMs(s.startsMs);
    const seen = new Set<number>();
    const lostFrames = new Set<number>();
    for (const e of s.entries) {
      if (!seen.has(e.frame)) { seen.add(e.frame); totalFrames++; }
      if (starWasFound(e.err) || lostFrames.has(e.frame)) continue;
      lostFrames.add(e.frame);
      const t = base == null ? null : base + e.dt * 1000;
      const reason = LOST_REASON_OF(e.info);
      lostReasons[reason] = (lostReasons[reason] ?? 0) + 1;
      if (t != null) lostTimes.push(t);
      lostOcc.push({ tMs: t, section: sectionIdx, lines: [], note: e.info || null, value: e.frame });
    }
    for (const run of extractGAResults(s)) {
      if (base != null && run.startTime !== undefined) {
        const end = run.endTime ?? s.duration;
        activity.push({ kind: 'ga', startMs: base + run.startTime * 1000, endMs: base + end * 1000, section: sectionIdx });
      }
      for (const m of run.metrics) {
        const bm = GA_BACKLASH.exec(m);
        if (bm) backlash.push({ tMs: base == null ? NaN : base + s.duration * 1000, ms: +bm[1], section: sectionIdx });
      }
    }
  });
  // The GA measures backlash with the same routine the Backlash tool uses, so its
  // run also shows up as a BLT sequence in the debug log: keep the GA's own figure.
  const gaTimes = backlash.map((b) => b.tMs);
  for (const b of blt) {
    if (gaTimes.some((t) => Math.abs(t - b.tMs) <= GA_BLT_SAME_RUN_MS)) continue;
    backlash.push({ tMs: b.tMs, ms: b.ms, section: sectionAt(spans, b.tMs, 60_000) });
  }

  if (lostOcc.length > 0) {
    const pct = totalFrames > 0 ? (100 * lostOcc.length) / totalFrames : 0;
    issues.push(makeIssue('lostStarGuiding', 'lostStarGuiding', 'lostStar', lostStarSeverity(pct), lostOcc, {
      count: lostOcc.length, value: pct, total: totalFrames,
      bins: perMinute(lostTimes), breakdown: lostReasons,
    }));
  }

  // ---- Backlash ------------------------------------------------------------------------------
  const measured = backlash.filter((b) => Number.isFinite(b.ms));
  if (measured.length > 0) {
    const worst = measured.reduce((a, b) => (b.ms > a.ms ? b : a));
    issues.push(makeIssue('backlash', 'backlash', 'setup', backlashSeverity(worst.ms),
      measured.map((b) => ({ tMs: Number.isFinite(b.tMs) ? b.tMs : null, section: b.section, lines: [], note: null, value: b.ms })),
      { value: worst.ms }));
  }

  // ---- Calibrations --------------------------------------------------------------------------
  const debugCalErrors = scan ? scan.errors.filter((e) => e.key === 'calibration') : [];
  const usedCalErrors = new Set<DebugErrorEvent>();
  const failed: Occurrence[] = [];
  const incomplete: Occurrence[] = [];
  const badOrtho: Occurrence[] = [];
  let completed = 0;
  let worstOrtho: number | null = null;
  log.sections.forEach((loc, sectionIdx) => {
    if (loc.type !== 'CALIBRATION') return;
    const cal = log.calibrations[loc.idx];
    const t = cal.startsMs == null ? null : toWallClockMs(cal.startsMs);
    const steps = cal.entries.length;
    if (cal.outcome === 'failed') {
      const span = spans.find((s) => s.section === sectionIdx);
      const ev = debugCalErrors.find((e) => !usedCalErrors.has(e) && t != null
        && e.root.tMs >= t - 2_000 && e.root.tMs <= (span?.endMs ?? t) + 60_000);
      if (ev) usedCalErrors.add(ev);
      failed.push({ tMs: t, section: sectionIdx, lines: ev ? errorLines(ev) : [], note: cal.failure, value: steps });
    } else if (cal.outcome === 'incomplete') {
      incomplete.push({ tMs: t, section: sectionIdx, lines: [], note: null, value: steps });
    } else {
      completed++;
      const deg = calibrationOrthoDeg(cal);
      if (deg != null) {
        worstOrtho = worstOrtho == null ? deg : Math.max(worstOrtho, deg);
        if (orthoSeverity(deg) !== 'info') badOrtho.push({ tMs: t, section: sectionIdx, lines: [], note: null, value: deg });
      }
    }
  });
  for (const ev of debugCalErrors) {
    if (usedCalErrors.has(ev)) continue;
    failed.push({ tMs: ev.root.tMs, section: sectionAt(spans, ev.root.tMs, 60_000), lines: errorLines(ev), note: ev.message, value: null });
  }
  const totalCals = log.calibrations.length;
  if (failed.length > 0) {
    issues.push(makeIssue('calibrationFailed', 'calibrationFailed', 'setup', 'problem', failed, {
      alert: failed.find((o) => o.note)?.note ?? null,
    }));
  }
  if (incomplete.length > 0) issues.push(makeIssue('calibrationIncomplete', 'calibrationIncomplete', 'setup', 'warning', incomplete));
  if (badOrtho.length > 0) {
    issues.push(makeIssue('orthogonality', 'orthogonality', 'setup', 'warning', badOrtho, {
      value: Math.max(...badOrtho.map((o) => o.value ?? 0)),
    }));
  }
  if (totalCals > 0) {
    const calOcc: Occurrence[] = log.sections.flatMap((loc, i) => {
      if (loc.type !== 'CALIBRATION') return [];
      const c = log.calibrations[loc.idx];
      return [{ tMs: c.startsMs == null ? null : toWallClockMs(c.startsMs), section: i, lines: [], note: c.outcome, value: c.entries.length }];
    });
    issues.push(makeIssue('calibration', 'calibration', 'setup', 'info', calOcc, {
      count: completed, total: totalCals, value: worstOrtho,
    }));
  }

  // ---- Debug log: errors, alerts, looping lost star, refused requests, explained ---------------
  if (scan) {
    const groups = new Map<string, DebugErrorEvent[]>();
    for (const ev of scan.errors) {
      if (ev.key === 'calibration') continue;
      const k = ev.key === 'other' ? `other|${ev.message}` : ev.key === 'connect' ? `connect|${ev.device}` : ev.key;
      const g = groups.get(k);
      if (g) g.push(ev); else groups.set(k, [ev]);
    }
    for (const [k, evs] of groups) {
      const first = evs[0];
      const kind = ERROR_KIND[first.key as Exclude<ErrorKey, 'calibration'>];
      const occ = evs.map((ev) => ({
        tMs: ev.root.tMs, section: sectionAt(spans, ev.root.tMs), lines: errorLines(ev), note: ev.message, value: null,
      }));
      const doc = kind === 'connectFailed' && first.device === 'camera' ? DOCS.cameraConnect : DOCS[kind];
      issues.push(makeIssue(`err:${k}`, kind, 'error', 'problem', occ, {
        label: kind === 'otherError' ? first.message : null,
        device: first.device,
        alert: evs.find((e) => e.alert)?.alert?.message ?? null,
        doc,
      }));
    }

    const msgGroups = new Map<string, typeof scan.messages>();
    for (const m of scan.messages) {
      const g = msgGroups.get(m.message);
      if (g) g.push(m); else msgGroups.set(m.message, [m]);
    }
    for (const [text, ms] of msgGroups) {
      const advisory = /^Advisory:/i.test(text) || /calibration/i.test(text) && /vary|orthogonal|questionable/i.test(text);
      const occ = ms.map((m) => ({ tMs: m.tMs, section: sectionAt(spans, m.tMs), lines: [m as DebugLine], note: null, value: null }));
      issues.push(makeIssue(`msg:${text}`, advisory ? 'calAdvisory' : 'alert', advisory ? 'setup' : 'error',
        advisory ? 'warning' : 'problem', occ, { label: text, alert: text }));
    }

    const guiding = spans.filter((s) => s.type === 'GUIDING');
    const looping = scan.lostStar.filter((l) => !guiding.some((s) => l.tMs >= s.startMs - 2_000 && l.tMs <= s.endMs + 2_000));
    if (looping.length > 0) {
      const breakdown: Record<string, number> = {};
      for (const l of looping) breakdown[l.reason] = (breakdown[l.reason] ?? 0) + 1;
      const occ = looping.map((l) => ({ tMs: l.tMs, section: null, lines: [], note: l.reason, value: null }));
      issues.push(makeIssue('lostStarLooping', 'lostStarLooping', 'lostStar', 'info', occ, {
        bins: perMinute(looping.map((l) => l.tMs)), breakdown,
      }));
    }

    const refusedGroups = new Map<string, typeof scan.refused>();
    for (const r of scan.refused) {
      const k = `${r.method}: ${r.message}`;
      const g = refusedGroups.get(k);
      if (g) g.push(r); else refusedGroups.set(k, [r]);
    }
    for (const [k, rs] of refusedGroups) {
      const occ = rs.map((r) => ({ tMs: r.tMs, section: sectionAt(spans, r.tMs), lines: [r as DebugLine], note: k, value: null }));
      issues.push(makeIssue(`app:${k}`, 'appRefused', 'app', 'warning', occ, { label: k }));
    }

    // "Error reported capturing image": every exposure that ended in error is a warning,
    // with what came just before it as the breakdown (Stop, guide output off, an error…).
    if (scan.captureErrors.length > 0) {
      const breakdown: Record<string, number> = {};
      const occ: Occurrence[] = scan.captureErrors.map((c) => {
        breakdown[c.cause] = (breakdown[c.cause] ?? 0) + 1;
        const own: DebugLine = { line: c.line, tMs: c.tMs, text: c.text };
        const lines: DebugLine[] = c.prior ? [c.prior, own] : [own];
        return { tMs: c.tMs, section: sectionAt(spans, c.tMs), lines, note: c.cause, value: null };
      });
      issues.push(makeIssue('captureError', 'captureError', 'capture', 'warning', occ, { device: 'camera', breakdown }));
    }

    if (scan.explained.length > 0) {
      const breakdown: Record<string, number> = {};
      const occ: Occurrence[] = [];
      let cur: Occurrence | null = null;
      for (const e of scan.explained) {
        const cause = e.cause === 'guideOff' && e.ga ? 'ga' : e.cause;
        breakdown[cause] = (breakdown[cause] ?? 0) + 1;
        if (cur && cur.tMs != null && e.tMs - (cur.lines.at(-1)?.tMs ?? cur.tMs) <= CLUSTER_MS && cur.note === cause) {
          if (cur.lines.length < 12) cur.lines.push(e);
          cur.value = (cur.value ?? 0) + 1;
        } else {
          cur = { tMs: e.tMs, section: sectionAt(spans, e.tMs), lines: [e], note: cause, value: 1 };
          occ.push(cur);
        }
      }
      issues.push(makeIssue('explained', 'explained', 'explained', 'info', occ, {
        count: scan.explained.length, breakdown,
      }));
    }
  }

  issues.sort((a, b) =>
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
    || CATEGORY_ORDER[a.category] - CATEGORY_ORDER[b.category]
    || (a.firstMs ?? Infinity) - (b.firstMs ?? Infinity));

  const find = (kind: IssueKind) => issues.find((i) => i.kind === kind) ?? null;
  const errorIssues = issues.filter((i) => i.category === 'error');
  const lost = find('lostStarGuiding');
  const bl = find('backlash');
  const calRow = find('calibration');
  const calSeverity: Severity = issues.some((i) => i.kind === 'calibrationFailed') ? 'problem'
    : issues.some((i) => ['calibrationIncomplete', 'orthogonality', 'calAdvisory'].includes(i.kind)) ? 'warning' : 'info';
  const captureCount = scan ? scan.captureErrors.length : 0;
  const refusedCount = issues.filter((i) => i.kind === 'appRefused').reduce((n, i) => n + i.count, 0);

  const allTimes = [
    ...spans.flatMap((s) => [s.startMs, s.endMs]),
    ...issues.flatMap((i) => (i.kind === 'explained' ? [] : [i.firstMs, i.lastMs])),
  ].filter((t): t is number => t != null && Number.isFinite(t));

  return {
    hasDebug: scan != null,
    startMs: allTimes.length ? Math.min(...allTimes) : null,
    endMs: allTimes.length ? Math.max(...allTimes) : null,
    activity: activity.sort((a, b) => a.startMs - b.startMs),
    issues,
    problems: issues.filter((i) => i.severity === 'problem').length,
    warnings: issues.filter((i) => i.severity === 'warning').length,
    summary: {
      errors: scan ? {
        count: errorIssues.reduce((n, i) => n + i.count, 0),
        lines: errorIssues.reduce((n, i) => n + i.occurrences.reduce((m, o) => m + o.lines.length, 0), 0),
        severity: errorIssues.length > 0 ? 'problem' : 'info',
      } : null,
      lostStar: totalFrames > 0 ? {
        frames: lost?.count ?? 0, total: totalFrames, pct: lost?.value ?? 0, severity: lost?.severity ?? 'info',
      } : null,
      backlash: bl && bl.value != null ? { ms: bl.value, severity: bl.severity } : null,
      calibration: calRow ? { completed, total: totalCals, worstOrthoDeg: worstOrtho, severity: calSeverity } : null,
      capture: scan ? { count: captureCount, severity: captureCount > 0 ? 'warning' : 'info' } : null,
      app: scan ? { refused: refusedCount, severity: refusedCount > 0 ? 'warning' : 'info' } : null,
      explained: scan ? { lines: scan.explained.length } : null,
    },
  };
}

export { LIMITS };
