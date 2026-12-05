import { debugLineClock } from '../debugTimestamps';

/**
 * One pass over a PHD2 debug log that classifies every line Night health cares
 * about. Most "Error thrown" lines are not faults (see docs in
 * `.claude/memory/errors-explorer-design.md`), so each one is sorted into:
 *
 *  - a **real error** (grouped later by `key`), with its follow-on lines
 *    (echoes such as "Error reported moving", or "guide failed" right after a
 *    driver error) folded in and the PHD2 alert / dialog attached;
 *  - an **explained** line, when the log itself records the cause: guide output
 *    was switched off (Guiding Assistant, or the user), Stop / `stop_capture`
 *    / a Calibration Assistant slew just before, or equipment disconnecting;
 *  - a **lost-star** throw (`newStar not found`), counted but not listed — the
 *    guide log and the status line carry the reason;
 *  - a **capture error** ("Error reported capturing image": an exposure that
 *    ended in error), tracked on its own with what came just before it.
 *
 * Times are TZ-independent wall-clock ms (see `debugTimestamps.ts`).
 */

export type ErrorKey =
  | 'pulseGuide' | 'connect' | 'calibration' | 'camera' | 'slewing' | 'starSelect' | 'other';
export type ExplainCause = 'guideOff' | 'stop' | 'disconnect';
/** What came just before a capture error: an explained throw's cause, a real error, or nothing logged. */
export type CaptureCause = ExplainCause | 'ga' | 'error' | 'other';
export type LostReason = 'lowSnr' | 'massChanged' | 'lowHfd' | 'lowMass' | 'noStar';
export type Device = 'mount' | 'camera' | 'other';

export interface DebugLine {
  /** 1-based line number in the debug log. */
  line: number;
  tMs: number;
  /** The line without its leading `HH:MM:SS.mmm delta thread` columns. */
  text: string;
}

export interface DebugErrorEvent {
  key: ErrorKey;
  device: Device;
  /** Text after `->` on the root line, e.g. "ASCOM Scope: scope is still moving after 1 second". */
  message: string;
  root: DebugLine;
  follow: DebugLine[];
  /** The PHD2 alert or dialog shown for this error, if any. */
  alert: PhdMessage | null;
}

export interface ExplainedLine extends DebugLine {
  cause: ExplainCause;
  /** True for guide-output-off lines inside a Guiding Assistant run. */
  ga: boolean;
}

export interface PhdMessage extends DebugLine {
  kind: 'alert' | 'dialog';
  message: string;
}

export interface CaptureError extends DebugLine {
  cause: CaptureCause;
  /** The throw just before it, when there was one (shown for context). */
  prior: DebugLine | null;
}

export interface LostStarStatus {
  tMs: number;
  reason: LostReason;
}

export interface RefusedRequest extends DebugLine {
  method: string;
  message: string;
}

export interface DebugScan {
  errors: DebugErrorEvent[];
  explained: ExplainedLine[];
  /** Alerts and dialogs not attached to a real error. */
  messages: PhdMessage[];
  lostStar: LostStarStatus[];
  /** "Error reported capturing image": exposures that ended in error. */
  captureErrors: CaptureError[];
  /** Imaging-app *action* requests PHD2 refused (read-only `get_*` polls are ignored). */
  refused: RefusedRequest[];
  /** Spans where guide output was off (`MountGuidingEnabled: 0`). */
  guideOff: { startMs: number; endMs: number; ga: boolean }[];
  /** Total "Error thrown" lines, and how many of them were lost-star throws. */
  errorLines: number;
  lostStarLines: number;
}

const ERROR_THROWN = /Error thrown from (.*?)([^\\/]+):(\d+)->(.*)$/;
const STATUS_LOST = /Status Line: (?:Star lost - (low SNR|mass changed|low HFD|low mass)|No star found)/;
const EVSRV_REQ = /evsrv: cli (\S+) request: (.*)$/;
const EVSRV_ERR = /evsrv: cli (\S+) response: .*"error":\{"code":(-?\d+),"message":"((?:[^"\\]|\\.)*)"\}/;
const JSON_METHOD = /"method"\s*:\s*"([^"]+)"/;
const JSON_ID = /"id"\s*:\s*("(?:[^"\\]|\\.)*"|-?\d+)/;
const LEAD = /^\d{2}:\d{2}:\d{2}\.\d{3}\s+\S+\s+\S+\s?/;

/** A Stop, `stop_capture` or CA slew explains interruption errors this soon after. */
const STOP_WINDOW_MS = 15_000;
/** Follow-on errors land within this of their root. */
const FOLLOW_WINDOW_MS = 1_500;
/** Alerts / dialogs attach to an error this close in time (dialogs can precede the throw). */
const ALERT_WINDOW_MS = 3_000;

const ECHO = /^Error reported moving$/;
const CAPTURE_ERROR = /^Error reported capturing image$/;
/** The throw a capture error belongs to lands this soon before it. */
const CAPTURE_PRIOR_MS = 3_000;
const INTERRUPTION = /Capture failed|Time lapse interrupted|guide failed|thread interrupt|Move failed|MoveAxis failed/;
const MOVE_FAIL = /^(Move failed|MoveAxis failed|guide failed)$/;
const DISCONNECT = /when not connected|OnButtonDisconnect/;
const FOLLOW_ON = /^(guide failed|Move failed|MoveAxis failed|Calibration failed|Capture failed)$/;

const LOST_REASON: Record<string, LostReason> = {
  'low SNR': 'lowSnr', 'mass changed': 'massChanged', 'low HFD': 'lowHfd', 'low mass': 'lowMass',
};

export function classifyError(file: string, message: string): { key: ErrorKey; device: Device } {
  const f = file.toLowerCase();
  const device: Device = f.startsWith('scope') || f.startsWith('mount') ? 'mount'
    : f.startsWith('cam') ? 'camera' : 'other';
  let key: ErrorKey = 'other';
  if (/still moving|pulseguide/i.test(message)) key = 'pulseGuide';
  else if (/connected property|not responding|connect/i.test(message)) key = 'connect';
  else if (/calibration failed/i.test(message)) key = 'calibration';
  else if (/capture failed|exposure/i.test(message)) key = 'camera';
  else if (/slewing/i.test(message)) key = 'slewing';
  else if (/autofind|no star|star selected/i.test(message)) key = 'starSelect';
  return { key, device: key === 'camera' ? 'camera' : device };
}

const stripLead = (raw: string): string => raw.replace(LEAD, '');

export function scanDebugLog(text: string, dayAnchorMs: number): DebugScan {
  const out: DebugScan = {
    errors: [], explained: [], messages: [], lostStar: [], refused: [], guideOff: [], captureErrors: [],
    errorLines: 0, lostStarLines: 0,
  };
  const clock = debugLineClock(dayAnchorMs);
  const pending = new Map<string, string>(); // "cli|id" → method
  const allMessages: PhdMessage[] = [];

  let guideOffSince: number | null = null;
  let gaArmed = false;
  let lastStopMs = -Infinity;
  /** The most recent classified throw, for echo / follow-on folding. */
  let last: { kind: 'error'; ev: DebugErrorEvent } | { kind: 'explained'; ln: ExplainedLine } | null = null;

  let lineNo = 0;
  let start = 0;
  const n = text.length;
  while (start < n) {
    let end = text.indexOf('\n', start);
    if (end < 0) end = n;
    let raw = text.slice(start, end);
    start = end + 1;
    lineNo++;
    if (raw.endsWith('\r')) raw = raw.slice(0, -1);
    const tMs = clock(raw);

    // Cheap prefilters: every interesting line contains one of these.
    if (raw.includes('Error thrown')) {
      out.errorLines++;
      const m = ERROR_THROWN.exec(raw);
      if (!m) continue;
      const file = m[2];
      const message = m[4].trim();
      const dl: DebugLine = { line: lineNo, tMs, text: stripLead(raw) };
      if (message.includes('newStar not found')) { out.lostStarLines++; last = null; continue; }

      // An exposure that ended in error: its own category, tagged with what came just before.
      if (CAPTURE_ERROR.test(message)) {
        const priorLine = last && (last.kind === 'error' ? last.ev.follow.at(-1) ?? last.ev.root : last.ln);
        const near = priorLine && tMs - priorLine.tMs <= CAPTURE_PRIOR_MS ? priorLine : null;
        let cause: CaptureCause;
        if (near && last?.kind === 'error') cause = 'error';
        else if (near && last?.kind === 'explained') cause = last.ln.cause === 'guideOff' && last.ln.ga ? 'ga' : last.ln.cause;
        else if (tMs - lastStopMs <= STOP_WINDOW_MS) cause = 'stop';
        else if (guideOffSince !== null) cause = gaArmed ? 'ga' : 'guideOff';
        else cause = 'other';
        const prior = near ? { line: near.line, tMs: near.tMs, text: near.text } : null;
        out.captureErrors.push({ ...dl, cause, prior });
        continue;
      }

      // Echo of the previous throw: fold into whatever it belonged to.
      if (ECHO.test(message) && last) {
        if (last.kind === 'error') last.ev.follow.push(dl);
        else {
          const e: ExplainedLine = { ...dl, cause: last.ln.cause, ga: last.ln.ga };
          out.explained.push(e);
        }
        continue;
      }

      let cause: ExplainCause | null = null;
      if (DISCONNECT.test(message)) cause = 'disconnect';
      else if (guideOffSince !== null && MOVE_FAIL.test(message)) cause = 'guideOff';
      else if (tMs - lastStopMs <= STOP_WINDOW_MS && INTERRUPTION.test(message)) cause = 'stop';

      if (cause) {
        const e: ExplainedLine = { ...dl, cause, ga: cause === 'guideOff' && gaArmed };
        out.explained.push(e);
        last = { kind: 'explained', ln: e };
        continue;
      }

      if (last && last.kind === 'error' && FOLLOW_ON.test(message)
        && tMs - (last.ev.follow.at(-1)?.tMs ?? last.ev.root.tMs) <= FOLLOW_WINDOW_MS) {
        last.ev.follow.push(dl);
        continue;
      }

      const { key, device } = classifyError(file, message);
      const ev: DebugErrorEvent = { key, device, message, root: dl, follow: [], alert: null };
      out.errors.push(ev);
      last = { kind: 'error', ev };
      continue;
    }

    if (raw.includes('MountGuidingEnabled: ')) {
      const on = /MountGuidingEnabled: 1/.test(raw);
      if (!on && guideOffSince === null) guideOffSince = tMs;
      if (on && guideOffSince !== null) {
        out.guideOff.push({ startMs: guideOffSince, endMs: tMs, ga: gaArmed });
        guideOffSince = null;
        gaArmed = false;
      }
      continue;
    }
    if (raw.includes('GuidingAssistant: Disabling guide output')) { gaArmed = true; continue; }
    if (raw.includes('Stop button clicked') || raw.includes('CalAsst: slew')) { lastStopMs = tMs; continue; }

    if (raw.includes('Status Line: ')) {
      const m = STATUS_LOST.exec(raw);
      if (m) out.lostStar.push({ tMs, reason: m[1] ? LOST_REASON[m[1]] : 'noStar' });
      continue;
    }

    const ai = raw.indexOf(' Alert: ');
    if (ai >= 0) {
      allMessages.push({ line: lineNo, tMs, text: stripLead(raw), kind: 'alert', message: raw.slice(ai + 8).trim() });
      continue;
    }
    const di = raw.indexOf('wxMessageBoxProxy(');
    if (di >= 0) {
      const body = raw.slice(di + 18).replace(/\)\s*$/, '').trim();
      allMessages.push({ line: lineNo, tMs, text: stripLead(raw), kind: 'dialog', message: body });
      continue;
    }

    if (raw.includes('evsrv: cli ')) {
      const req = EVSRV_REQ.exec(raw);
      if (req) {
        const method = JSON_METHOD.exec(req[2])?.[1];
        const id = JSON_ID.exec(req[2])?.[1];
        if (method === 'stop_capture') lastStopMs = tMs;
        if (method && id !== undefined) pending.set(`${req[1]}|${id}`, method);
        continue;
      }
      const err = EVSRV_ERR.exec(raw);
      if (err) {
        const id = JSON_ID.exec(raw.slice(raw.lastIndexOf('"id"')))?.[1];
        const k = `${err[1]}|${id}`;
        const method = pending.get(k);
        pending.delete(k);
        if (method && !method.startsWith('get_')) {
          out.refused.push({ line: lineNo, tMs, text: stripLead(raw), method, message: err[3] });
        }
      } else if (raw.includes(' response: ')) {
        const id = JSON_ID.exec(raw.slice(Math.max(0, raw.lastIndexOf('"id"'))))?.[1];
        const cli = /evsrv: cli (\S+)/.exec(raw)?.[1];
        if (cli && id !== undefined) pending.delete(`${cli}|${id}`);
      }
    }
  }
  if (guideOffSince !== null) out.guideOff.push({ startMs: guideOffSince, endMs: Infinity, ga: gaArmed });

  // Attach each alert / dialog to the nearest real error close in time.
  for (const msg of allMessages) {
    let best: DebugErrorEvent | null = null;
    let bestDt = Infinity;
    for (const ev of out.errors) {
      const dt = Math.abs(ev.root.tMs - msg.tMs);
      if (dt > ALERT_WINDOW_MS) { if (ev.root.tMs > msg.tMs) break; continue; }
      if (dt < bestDt) { best = ev; bestDt = dt; }
    }
    if (best && !best.alert) best.alert = msg;
    else if (!best) out.messages.push(msg);
  }
  return out;
}
