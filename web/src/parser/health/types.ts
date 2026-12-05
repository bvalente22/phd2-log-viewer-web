import type { DebugLine, Device } from './debugScan';

export type Severity = 'problem' | 'warning' | 'info';
export type Category = 'error' | 'capture' | 'lostStar' | 'setup' | 'app' | 'explained';

export type IssueKind =
  | 'pulseGuideFailed' | 'connectFailed' | 'cameraFailed' | 'slewing' | 'starSelectFailed'
  | 'otherError' | 'alert'
  | 'captureError'
  | 'calibrationFailed' | 'calibrationIncomplete' | 'orthogonality' | 'calAdvisory'
  | 'calibration' | 'backlash'
  | 'lostStarGuiding' | 'lostStarLooping'
  | 'appRefused'
  | 'explained';

/** One occurrence of an issue, with the debug-log lines that make it up (if any). */
export interface Occurrence {
  /** Wall-clock ms (TZ-independent, see `debugTimestamps.ts`), or null when unknown. */
  tMs: number | null;
  /** Index into `GuideLog.sections`, or null when outside every section. */
  section: number | null;
  lines: DebugLine[];
  /** Short free text, e.g. a calibration's failure line or a refused request. */
  note: string | null;
  /** A numeric detail, e.g. steps taken by an incomplete calibration. */
  value: number | null;
}

export interface HealthIssue {
  id: string;
  kind: IssueKind;
  category: Category;
  severity: Severity;
  /** Literal text for kinds without a fixed title (other errors, alerts, refused requests). */
  label: string | null;
  device: Device | null;
  /** Occurrences, frames or lines, depending on the kind. */
  count: number;
  /** Backlash ms, worst orthogonality °, or lost-star % — whatever the kind measures. */
  value: number | null;
  /** Denominator where it applies (calibration attempts, guide frames). */
  total: number | null;
  /** Wall ms of each occurrence, for the timeline and the row's night strip. */
  times: number[];
  /** Per-minute counts, for lost-star kinds. */
  bins: { tMs: number; n: number }[] | null;
  firstMs: number | null;
  lastMs: number | null;
  sections: number[];
  /** Occurrences (or frames) per section index, counted before the occurrence cap. */
  sectionCounts: Record<number, number>;
  /** Text of the PHD2 alert or dialog shown for this issue (first one). */
  alert: string | null;
  /** Sub-counts: lost-star reasons, explained causes. */
  breakdown: Record<string, number> | null;
  occurrences: Occurrence[];
  /** Matching section of the PHD2 online manual. */
  doc: string;
}

export interface ActivitySpan {
  kind: 'guide' | 'cal' | 'ga';
  startMs: number;
  endMs: number;
  section: number | null;
}

export interface NightHealth {
  hasDebug: boolean;
  startMs: number | null;
  endMs: number | null;
  activity: ActivitySpan[];
  /** Sorted: problems, then warnings, then everything else; by category and time within. */
  issues: HealthIssue[];
  problems: number;
  warnings: number;
  summary: HealthSummary;
}

export interface HealthSummary {
  /** null without a debug log. */
  errors: { count: number; lines: number; severity: Severity } | null;
  lostStar: { frames: number; total: number; pct: number; severity: Severity } | null;
  backlash: { ms: number; severity: Severity } | null;
  calibration: { completed: number; total: number; worstOrthoDeg: number | null; severity: Severity } | null;
  /** Exposures PHD2 reported as ended in error; null without a debug log. */
  capture: { count: number; severity: Severity } | null;
  /** null without a debug log. */
  app: { refused: number; severity: Severity } | null;
  /** null without a debug log. */
  explained: { lines: number } | null;
}
