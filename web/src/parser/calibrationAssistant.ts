/**
 * Was PHD2's Calibration Assistant used for each calibration in a guide log?
 * The guide log doesn't say; the companion DEBUG log does. The assistant writes
 * lines prefixed `CalAsst:` (current PHD2) — matched together with `CA:` (the
 * prefix the user first asked for, which PHD2 uses inside some of the
 * assistant's error messages).
 *
 * The assistant's lines do NOT fall inside the calibration itself:
 *  - `CalAsst: slew from ra …` is written when the user slews from the
 *    assistant, typically 30–110 s BEFORE they click Calibrate;
 *  - its rating (`CalAsst: good result` / `acceptable result, (…)` /
 *    `poor result, (…)` / `calibration failed`) is written ~1 s AFTER the
 *    calibration completes (the assistant polls the guider every 1.5 s).
 * So each calibration is searched over a widened window (user decision):
 * from the previous time PHD2 started calibrating or guiding, through
 * `RESULT_TAIL_MS` after this calibration ends — capped at the next run start
 * so a later run's lines never leak back. A slew made before some unrelated
 * guiding run therefore doesn't count for a later calibration.
 *
 * Calibration boundaries come from the debug log's guider state changes:
 *  - every calibrate/guide run starts with `Changing from state X to
 *    CALIBRATING_PRIMARY` (even a guide start that reuses the calibration);
 *  - a guide-log calibration is matched to the closest transition into
 *    CALIBRATING_PRIMARY / CALIBRATING_SECONDARY (the second covers an AO
 *    setup's mount calibration) within `MATCH_TOLERANCE_MS` of its
 *    `Calibration Begins at` second-resolution time;
 *  - it ends at `guider state => CALIBRATED`, or at a transition out of the
 *    CALIBRATING_* states (stopped / failed).
 */

import {
  debugLineClock, debugLogAnchorMs, firstTimestampMsOfDay, toWallClockMs,
} from './debugTimestamps';

export type CalAssistVerdict = 'good' | 'acceptable' | 'poor' | 'failed';

export interface CalAssistResult {
  /** A Calibration Assistant line falls in this calibration's window. */
  used: boolean;
  /** The assistant's own rating of the calibration, when it logged one. */
  verdict: CalAssistVerdict | null;
  /** The assistant's stated reason for an acceptable / poor rating, e.g.
   *  "Orthogonality" (verbatim from the log, parentheses dropped). */
  reason: string | null;
}

/** Max gap between a guide-log calibration start and its debug-log state change. */
export const MATCH_TOLERANCE_MS = 5_000;
/** How long after a calibration ends its rating line is still looked for. */
export const RESULT_TAIL_MS = 10_000;

const CA_MARKERS = ['CalAsst:', 'CA:'];
const STATE_CHANGE = /Changing from state (\w+) to (\w+)/;
const CALIBRATED = 'guider state => CALIBRATED';
const VERDICT = /CalAsst: (?:(good) result|(acceptable) result|(poor) result|calibration (failed))(?:,\s*(.*?))?\s*$/;

interface CaLine { t: number; verdict: CalAssistVerdict | null; reason: string | null }

const isCalibrating = (state: string) => state.startsWith('CALIBRATING');

/**
 * Scan a debug log's text for each calibration's Calibration Assistant use.
 * `calStartsMs[i]` is the epoch ms of guide-log calibration `i`
 * (`Calibration.startsMs`). Returns one entry per calibration: null when the
 * calibration has no start time or the debug log doesn't cover it (no matching
 * state change — e.g. the debug log is from another night), so callers can tell
 * "not used" apart from "can't tell".
 */
export function scanCalibrationAssistant(
  text: string, calStartsMs: readonly (number | null)[],
): (CalAssistResult | null)[] {
  const firstStart = calStartsMs.find((s): s is number => s != null);
  if (firstStart == null) return calStartsMs.map(() => null);

  // Anchor the debug log's day so its timeline brackets the guide log's
  // calibrations even across midnight (same rule as the debug-log tab).
  const anchor = debugLogAnchorMs(firstStart, firstTimestampMsOfDay(text.slice(0, 4096).split('\n')));
  const clock = debugLineClock(anchor);

  const runStarts: number[] = [];   // every "→ CALIBRATING_PRIMARY"
  const phaseStarts: number[] = []; // every "→ CALIBRATING_PRIMARY | _SECONDARY"
  const ends: number[] = [];        // calibration finished, stopped or failed
  const caLines: CaLine[] = [];

  let i = 0;
  while (i < text.length) {
    const nl = text.indexOf('\n', i);
    const end = nl < 0 ? text.length : nl;
    let line = text.slice(i, end);
    if (line.endsWith('\r')) line = line.slice(0, -1);
    i = nl < 0 ? text.length : nl + 1;

    const t = clock(line);
    if (CA_MARKERS.some((m) => line.includes(m))) {
      const v = VERDICT.exec(line);
      const verdict = v ? ((v[1] ?? v[2] ?? v[3] ?? v[4]) as CalAssistVerdict) : null;
      const reason = v?.[5]?.replace(/[()]/g, '').trim() || null;
      caLines.push({ t, verdict, reason });
      continue;
    }
    if (line.includes(CALIBRATED)) {
      ends.push(t);
      continue;
    }
    const sc = STATE_CHANGE.exec(line);
    if (!sc) continue;
    const [, from, to] = sc;
    if (to === 'CALIBRATING_PRIMARY') runStarts.push(t);
    if (to === 'CALIBRATING_PRIMARY' || to === 'CALIBRATING_SECONDARY') phaseStarts.push(t);
    else if (isCalibrating(from)) ends.push(t);
  }

  return calStartsMs.map((startsMs) => {
    if (startsMs == null) return null;
    const target = toWallClockMs(startsMs);
    let start: number | null = null;
    for (const p of phaseStarts) {
      if (Math.abs(p - target) <= MATCH_TOLERANCE_MS
        && (start == null || Math.abs(p - target) < Math.abs(start - target))) start = p;
    }
    if (start == null) return null;

    // The run this calibration belongs to, and the one before it.
    const runIdx = lastIndexAtOrBefore(runStarts, start);
    const lower = runIdx > 0 ? runStarts[runIdx - 1] : -Infinity;
    const nextRun = runStarts.find((r) => r > start);
    const calEnd = ends.find((e) => e >= start);
    let upper = calEnd != null ? calEnd + RESULT_TAIL_MS : Infinity;
    if (nextRun != null) upper = Math.min(upper, nextRun);

    const inWindow = caLines.filter((l) => l.t > lower && l.t < upper);
    // A rating belongs to the calibration it follows, never one before it.
    const rated = inWindow.filter((l) => l.verdict && l.t >= start);
    const last = rated[rated.length - 1];
    return {
      used: inWindow.length > 0,
      verdict: last?.verdict ?? null,
      reason: last?.reason ?? null,
    };
  });
}

/** Index of the last element <= `t` in the ascending `xs`, or -1. */
function lastIndexAtOrBefore(xs: number[], t: number): number {
  let idx = -1;
  for (let k = 0; k < xs.length && xs[k] <= t; k++) idx = k;
  return idx;
}
