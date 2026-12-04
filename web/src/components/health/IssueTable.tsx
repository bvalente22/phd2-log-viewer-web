import { Fragment, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { DebugLine, HealthIssue, NightHealth, Severity } from '../../parser/health';
import { useLogStore } from '../../state/logStore';
import { useNightHealthStore } from '../../state/nightHealthStore';
import { useDebugLogStore } from '../../state/debugLogStore';
import { fmtInteger, wrapTip } from '../../i18n/format';
import type { TimeRange } from './HealthTimeline';
import { InfoPopover } from './InfoPopover';
import {
  CATEGORY_ICON, breakdownText, fmtClockMs, fmtClockSec, issueCount, issueInfoKey, issueName, issueWhen,
  sectionsText, wallToEpochMs,
} from './healthText';

/** Kinds whose Count is a measurement, not a tally — unchanged by a time range. */
const MEASURED = new Set<HealthIssue['kind']>(['backlash', 'orthogonality', 'calibration']);
/** Debug lines shown under an open row. */
const MAX_LINES = 60;

const inR = (ms: number | null, r: TimeRange) => ms != null && ms >= r[0] && ms <= r[1];

export function issueInRange(i: HealthIssue, r: TimeRange): boolean {
  return i.times.some((ms) => inR(ms, r));
}

/** Count shown for the row while a range is picked. */
export function countInRange(i: HealthIssue, r: TimeRange): number {
  if (i.kind === 'explained') {
    return i.occurrences.filter((o) => inR(o.tMs, r)).reduce((n, o) => n + (o.value ?? 0), 0);
  }
  return i.times.filter((ms) => inR(ms, r)).length;
}

const DOT: Record<Severity, string> = { problem: 'nh-dot-problem', warning: 'nh-dot-warning', info: 'nh-dot-info' };

export function IssueTable({
  health, issues, range, openId, onToggle,
}: {
  health: NightHealth;
  issues: HealthIssue[];
  range: TimeRange | null;
  openId: string | null;
  onToggle: (id: string) => void;
}) {
  const { t } = useTranslation('health');
  if (issues.length === 0) {
    return <p className="py-6 text-center text-xs text-slate-500">{t('list.nothing')}</p>;
  }
  return (
    <table className="w-full table-fixed border-collapse text-[13px]" data-testid="health-issues">
      <thead>
        <tr className="text-left text-[10.5px] uppercase tracking-wider text-slate-500">
          <th className="w-[26px] border-b border-slate-800 px-2 py-1" />
          <th className="border-b border-slate-800 px-2 py-1 font-semibold">{t('list.issue')}</th>
          <th className="w-[130px] border-b border-slate-800 px-2 py-1 font-semibold">{t('list.count')}</th>
          <th className="w-[124px] border-b border-slate-800 px-2 py-1 font-semibold">{t('list.when')}</th>
          <th className="w-[72px] border-b border-slate-800 px-2 py-1 font-semibold">{t('list.section')}</th>
          <th className="hidden w-[166px] border-b border-slate-800 px-2 py-1 font-semibold md:table-cell">{t('list.night')}</th>
          <th className="w-[24px] border-b border-slate-800" />
        </tr>
      </thead>
      <tbody>
        {issues.map((i) => {
          const open = openId === i.id;
          const quiet = i.severity === 'info';
          const times = range ? i.times.filter((ms) => inR(ms, range)) : i.times;
          const count = range && !MEASURED.has(i.kind) ? countInRange(i, range) : i.count;
          const countText = range && i.kind === 'lostStarGuiding' ? fmtInteger(count) : issueCount(t, i, count);
          const info = t(issueInfoKey(i));
          return (
            <Fragment key={i.id}>
              <tr
                data-issue-id={i.id}
                data-severity={i.severity}
                onClick={() => onToggle(i.id)}
                className={`cursor-pointer ${open ? 'bg-slate-800/60' : 'hover:bg-slate-800/40'} ${quiet ? 'text-slate-400' : 'text-slate-200'}`}
                aria-expanded={open}
              >
                <td className={`px-2 py-1.5 ${open ? '' : 'border-b border-slate-800/70'}`}><span className={`nh-dot ${DOT[i.severity]}`} /></td>
                <td className={`truncate px-2 py-1.5 ${open ? '' : 'border-b border-slate-800/70'}`}>
                  <span className="inline-block w-[18px] text-center text-slate-500" aria-hidden>{CATEGORY_ICON[i.category]}</span>
                  <span title={issueName(t, i)}>{issueName(t, i)}</span>
                  {i.alert && i.kind !== 'alert' && i.kind !== 'calAdvisory' && (
                    <span className="ms-1.5 text-[10px] text-slate-500" title={wrapTip(`${t('list.alertTooltip')}: ${i.alert}`)}>▲</span>
                  )}
                  <span className="ms-1.5">
                    <InfoPopover
                      ariaLabel={t('info.button')}
                      title={wrapTip(info)}
                      triggerClassName="text-[12px] text-slate-500 hover:text-sky-300"
                    >
                      <div className="mb-1 font-semibold">{issueName(t, i)}</div>
                      <p className="leading-relaxed text-slate-300" data-testid="issue-info">{info}</p>
                      <a
                        href={i.doc}
                        target="_blank"
                        rel="noreferrer"
                        className="nh-accent mt-2 inline-block hover:underline"
                      >
                        {t('info.manual')} ›
                      </a>
                    </InfoPopover>
                  </span>
                </td>
                <td className={`truncate px-2 py-1.5 tabular-nums ${open ? '' : 'border-b border-slate-800/70'}`}>{countText}</td>
                <td className={`truncate px-2 py-1.5 font-mono text-[12px] tabular-nums ${open ? '' : 'border-b border-slate-800/70'}`}>{issueWhen(times)}</td>
                <td className={`truncate px-2 py-1.5 ${open ? '' : 'border-b border-slate-800/70'}`}>{sectionsText(i.sections)}</td>
                <td className={`hidden px-2 py-1.5 md:table-cell ${open ? '' : 'border-b border-slate-800/70'}`}>
                  <MiniStrip health={health} issue={i} />
                </td>
                <td className={`text-center text-slate-500 ${open ? '' : 'border-b border-slate-800/70'}`}>{open ? '▾' : '›'}</td>
              </tr>
              {open && (
                <tr className="bg-slate-800/60">
                  <td />
                  <td colSpan={6} className="border-b border-slate-800/70 px-2 pb-3">
                    <IssueDetail t={t} health={health} issue={i} range={range} />
                  </td>
                </tr>
              )}
            </Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

/** Where in the night the issue happened, as a tiny strip. */
function MiniStrip({ health, issue }: { health: NightHealth; issue: HealthIssue }) {
  if (health.startMs == null || health.endMs == null) return null;
  const w = 150;
  const h = 16;
  const span = Math.max(1, health.endMs - health.startMs);
  const X = (ms: number) => 2 + ((ms - health.startMs!) / span) * (w - 4);
  const col = issue.severity === 'problem' ? 'var(--nh-problem)' : issue.severity === 'warning' ? 'var(--nh-warn)' : 'var(--nh-quiet)';
  const maxN = Math.max(1, ...(issue.bins ?? []).map((b) => b.n));
  return (
    <svg width={w} height={h} className="block" aria-hidden>
      <line x1={2} x2={w - 2} y1={h - 2} y2={h - 2} stroke="var(--nh-quiet)" strokeOpacity={0.4} />
      {issue.bins
        ? issue.bins.map((b) => {
            const bh = Math.max(1.5, (b.n / maxN) * (h - 4));
            return <rect key={b.tMs} x={X(b.tMs)} y={h - 2 - bh} width={1.4} height={bh} fill={col} />;
          })
        : issue.times.slice(0, 200).map((ms, k) => (
            <rect key={k} x={X(ms) - 1} y={2} width={2.2} height={h - 4} fill={col} />
          ))}
    </svg>
  );
}

/** Debug line → "HH:MM:SS.mmm  message", shortening an error's source path to its file name. */
function compact(l: DebugLine): string {
  const msg = l.text
    .replace(/^\d{2}:\d{2}:\d{2}\.\d{3}\s+\S+\s+\S+\s+/, '')
    .replace(/^Error thrown from .*?[\\/]([^\\/]+?)->/, 'Error thrown  $1 → ');
  return `${fmtClockMs(l.tMs)}  ${msg}`;
}

function IssueDetail({
  t, health, issue, range,
}: {
  t: TFunction; health: NightHealth; issue: HealthIssue; range: TimeRange | null;
}) {
  const log = useLogStore((s) => s.log);
  const name = useLogStore((s) => s.meta?.name ?? '');
  const selectSection = useLogStore((s) => s.selectSection);
  const setOpen = useNightHealthStore((s) => s.setOpen);
  const [copied, setCopied] = useState(false);

  const occ = range ? issue.occurrences.filter((o) => inR(o.tMs, range)) : issue.occurrences;
  const seen = new Set<number>();
  const lines: DebugLine[] = [];
  for (const o of occ) {
    for (const l of o.lines) {
      if (seen.has(l.line)) continue;
      seen.add(l.line);
      lines.push(l);
    }
  }
  lines.sort((a, b) => a.line - b.line);
  const shown = lines.slice(0, MAX_LINES);
  const breakdown = breakdownText(t, issue);
  // Occurrences without log lines (calibrations, backlash): one short line each.
  const plain = lines.length === 0 && !issue.bins
    ? occ.filter((o) => o.tMs != null || o.section != null).slice(0, 12)
    : [];

  const firstOcc = occ.find((o) => o.tMs != null) ?? null;
  const section = occ.find((o) => o.section != null)?.section ?? issue.sections[0] ?? null;

  const openDebug = () => {
    if (!log || !firstOcc?.tMs) return;
    const starts = [...log.sessions.map((s) => s.startsMs), ...log.calibrations.map((c) => c.startsMs)]
      .filter((x): x is number => x != null);
    const sectionLoc = section != null ? log.sections[section] : null;
    const startsMs = sectionLoc
      ? (sectionLoc.type === 'GUIDING' ? log.sessions[sectionLoc.idx].startsMs : log.calibrations[sectionLoc.idx].startsMs)
      : starts.length ? Math.min(...starts) : null;
    void useDebugLogStore.getState().openForSample({
      guideLogName: name,
      startsMs: startsMs ?? null,
      targetEpochMs: wallToEpochMs(firstOcc.tMs),
    });
  };

  const copy = () => {
    const text = shown.length ? shown.map((l) => l.text).join('\n') : issueName(t, issue);
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="space-y-2 text-xs" data-testid="issue-detail">
      {breakdown && <div className="text-slate-400">{breakdown}</div>}
      {shown.length > 0 && (
        <div className="overflow-hidden rounded border border-slate-800 bg-slate-950/40 py-1 font-mono text-[11.5px]">
          {shown.map((l) => (
            <div
              key={l.line}
              className={`truncate px-2.5 py-px ${/Error thrown/.test(l.text) ? 'nh-hl' : 'text-slate-400'}`}
              title={l.text}
            >
              {compact(l)}
            </div>
          ))}
          {lines.length > shown.length && (
            <div className="px-2.5 py-px text-slate-500">{t('list.more', { count: lines.length - shown.length })}</div>
          )}
        </div>
      )}
      {plain.length > 0 && (
        <ul className="space-y-0.5 text-slate-400">
          {plain.map((o, k) => (
            <li key={k} className="tabular-nums">
              {o.tMs != null ? fmtClockSec(o.tMs) : '—'}
              {o.section != null && <> · §{o.section + 1}</>}
              {o.value != null && issue.kind === 'backlash' && <> · {fmtInteger(o.value)} ms</>}
              {o.value != null && issue.kind === 'orthogonality' && <> · {o.value.toFixed(1)}°</>}
              {o.value != null && (issue.kind === 'calibrationIncomplete' || issue.kind === 'calibration') && (
                <> · {t('list.steps', { count: o.value, n: fmtInteger(o.value) })}</>
              )}
              {o.note && issue.kind !== 'backlash' && <> · {o.note}</>}
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-1.5">
        {section != null && (
          <button
            type="button"
            onClick={() => { setOpen(false); selectSection(section); }}
            className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
          >
            ↗ {t('list.openSection', { n: section + 1 })}
          </button>
        )}
        {health.hasDebug && firstOcc && (
          <button
            type="button"
            onClick={openDebug}
            className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
          >
            ⧉ {t('list.debugLog')}
          </button>
        )}
        <button
          type="button"
          onClick={copy}
          className="rounded border border-slate-700 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
        >
          {copied ? '✓' : '⎘'} {t('list.copy')}
        </button>
      </div>
    </div>
  );
}
