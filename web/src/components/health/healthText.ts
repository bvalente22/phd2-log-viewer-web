import type { TFunction } from 'i18next';
import type { Category, HealthIssue, Severity } from '../../parser/health';
import { fmtInteger, fmtNumber } from '../../i18n/format';

/** Category icons: the only thing that tells categories apart (colour is severity). */
export const CATEGORY_ICON: Record<Category, string> = {
  error: '✕',
  capture: '▣',
  lostStar: '☆',
  setup: '◆',
  app: '⇄',
  explained: '○',
};

export const SEVERITY_TEXT: Record<Severity, string> = {
  problem: 'nh-problem',
  warning: 'nh-warning',
  info: 'text-slate-400',
};

const pad = (n: number) => String(n).padStart(2, '0');

/** Wall-clock ms (local clock digits encoded as UTC) → "HH:MM". */
export function fmtClock(ms: number): string {
  const d = new Date(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** Wall-clock ms → "HH:MM:SS". */
export function fmtClockSec(ms: number): string {
  const d = new Date(ms);
  return `${fmtClock(ms)}:${pad(d.getUTCSeconds())}`;
}

/** Wall-clock ms → "HH:MM:SS.mmm". */
export function fmtClockMs(ms: number): string {
  return `${fmtClockSec(ms)}.${String(new Date(ms).getUTCMilliseconds()).padStart(3, '0')}`;
}

/** Wall-clock ms → "YYYY-MM-DD". */
export function fmtDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

/** Wall-clock ms back to a real epoch in this browser's time zone. */
export function wallToEpochMs(ms: number): number {
  const d = new Date(ms);
  return new Date(
    d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(),
    d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds(),
  ).getTime();
}

/** Display title of an issue. */
export function issueName(t: TFunction, i: HealthIssue): string {
  switch (i.kind) {
    case 'otherError':
    case 'alert':
    case 'calAdvisory':
      return i.label ?? t(`kinds.${i.kind}`);
    case 'connectFailed':
      return t('kinds.connectFailed', { device: t(`devices.${i.device ?? 'other'}`) });
    case 'appRefused':
      return t('kinds.appRefused', { label: i.label ?? '' });
    default:
      return t(`kinds.${i.kind}`);
  }
}

/** Manual summary for the issue's ⓘ (key under `info.`). */
export function issueInfoKey(i: HealthIssue): string {
  if (i.kind === 'connectFailed' && i.device === 'camera') return 'info.cameraConnect';
  return `info.${i.kind}`;
}

/** The Count cell: occurrences, frames · %, ms, done / total… */
export function issueCount(t: TFunction, i: HealthIssue, count = i.count): string {
  switch (i.kind) {
    case 'lostStarGuiding':
      return t('list.frames', { n: fmtInteger(count), pct: fmtNumber(i.value ?? 0, 1) });
    case 'backlash':
      return `${fmtInteger(i.value ?? 0)} ms`;
    case 'orthogonality':
      return `${fmtNumber(i.value ?? 0, 1)}°`;
    case 'calibration':
      return i.value != null
        ? t('list.completedOrtho', { done: fmtInteger(i.count), total: fmtInteger(i.total ?? 0), deg: fmtNumber(i.value, 1) })
        : t('list.completed', { done: fmtInteger(i.count), total: fmtInteger(i.total ?? 0) });
    case 'explained':
      return t('list.lines', { count, n: fmtInteger(count) });
    default:
      return fmtInteger(count);
  }
}

/** The When cell: one time, or first – last. */
export function issueWhen(times: number[]): string {
  if (times.length === 0) return '—';
  const first = times[0];
  const last = times[times.length - 1];
  if (times.length === 1 || last - first < 60_000) return fmtClockSec(first);
  return `${fmtClock(first)} – ${fmtClock(last)}`;
}

/** The Section cell: 1-based section numbers, shortened. */
export function sectionsText(sections: number[]): string {
  if (sections.length === 0) return '—';
  const n = sections.map((s) => s + 1);
  if (n.length <= 3) return n.join(', ');
  return `${n[0]} – ${n[n.length - 1]}`;
}

/** "mass changed 54 · no star 22" for lost-star / explained breakdowns. */
export function breakdownText(t: TFunction, i: HealthIssue): string | null {
  if (!i.breakdown) return null;
  const ns = i.kind === 'explained' || i.kind === 'captureError' ? 'causes' : 'reasons';
  return Object.entries(i.breakdown)
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${t(`${ns}.${k}`)} ${fmtInteger(n)}`)
    .join(' · ');
}
