import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { LIMITS, type NightHealth, type Severity } from '../../parser/health';
import { useLogStore } from '../../state/logStore';
import { useNightHealth, useNightHealthStore, type HealthTab } from '../../state/nightHealthStore';
import { fmtDuration, fmtInteger, fmtNumber, wrapTip } from '../../i18n/format';
import { HealthTimeline, type TimeRange } from './HealthTimeline';
import { IssueTable, issueInRange } from './IssueTable';
import { InfoPopover } from './InfoPopover';
import { PerformanceTab } from './PerformanceTab';
import { fmtRatio } from './NightStats';
import type { NightPerformance } from './nightPerformance';
import { signed, useNightPerformance, useRmsFormat } from './useNightPerformance';
import {
  CATEGORY_ICON, fmtClock, fmtDay, issueCount, issueName, issueWhen, sectionsText,
} from './healthText';

type Filter = 'all' | 'problem' | 'warning';

/**
 * Night health: the whole log at once, in two tabs. Performance shows guiding
 * RMS across the night; Errors & warnings shows key numbers, a timeline of the
 * night, then one line per issue. Replaces the section view in the main pane
 * while open.
 */
export function NightHealthView() {
  const { t } = useTranslation('health');
  const health = useNightHealth();
  const reading = useNightHealthStore((s) => s.status === 'loading');
  const name = useLogStore((s) => s.meta?.name ?? '');
  const [range, setRange] = useState<TimeRange | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const tab = useNightHealthStore((s) => s.tab);
  const setTab = useNightHealthStore((s) => s.setTab);
  const perf = useNightPerformance();
  const fmtRms = useRmsFormat();

  const visible = useMemo(() => {
    if (!health) return [];
    return health.issues.filter((i) =>
      (filter === 'all' || i.severity === filter) && (!range || issueInRange(i, range)));
  }, [health, filter, range]);

  // Opened from a mark on the guide graph: show that issue's row, expanded.
  const focusId = useNightHealthStore((s) => s.focusId);
  useEffect(() => {
    if (!focusId || !health) return;
    useNightHealthStore.getState().clearFocus();
    if (!health.issues.some((i) => i.id === focusId)) return;
    setFilter('all');
    setRange(null);
    setOpenId(focusId);
    requestAnimationFrame(() => {
      document.querySelector(`[data-issue-id="${CSS.escape(focusId)}"]`)?.scrollIntoView({ block: 'nearest' });
    });
  }, [focusId, health]);

  if (!health) return null;
  const inRangeAll = range ? health.issues.filter((i) => issueInRange(i, range)) : health.issues;
  const problems = inRangeAll.filter((i) => i.severity === 'problem').length;
  const warnings = inRangeAll.filter((i) => i.severity === 'warning').length;
  const hidden = range ? health.issues.length - inRangeAll.length : 0;

  const pick = (id: string) => {
    setFilter('all');
    if (range && !health.issues.find((i) => i.id === id && issueInRange(i, range))) setRange(null);
    setOpenId(id);
    requestAnimationFrame(() => {
      document.querySelector(`[data-issue-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    });
  };

  const copySummary = () => {
    void navigator.clipboard?.writeText(summaryText(t, health, name, perf, fmtRms)).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className="nh flex h-full flex-col overflow-hidden" data-testid="night-health">
      {/* Identification strip, like the section views' SectionSummary. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-slate-800 bg-slate-900/40 px-3 py-1.5 text-xs">
        <span className="max-w-[40ch] truncate text-slate-400" title={name}>{name}</span>
        <span className="text-slate-600">·</span>
        <span className="nh-accent font-semibold">☾ {t('title')}</span>
        {health.startMs != null && health.endMs != null && (
          <>
            <span className="text-slate-600">·</span>
            <span className="tabular-nums text-slate-400">
              {fmtDay(health.startMs)} · {fmtClock(health.startMs)} → {fmtClock(health.endMs)}
            </span>
          </>
        )}
        {health.hasDebug ? (
          <span
            className="rounded border border-slate-600 px-1 text-[10px] font-semibold text-slate-300"
            title={t('strip.debugTooltip')}
          >D</span>
        ) : (
          <span className="text-slate-500" title={wrapTip(t('strip.guideOnlyTooltip'))}>· {t('strip.guideOnly')}</span>
        )}
        {reading && <span className="text-slate-500">· {t('entry.reading')}</span>}
        <button
          type="button"
          onClick={copySummary}
          className="ms-auto rounded border border-slate-700 px-2 py-0.5 text-slate-300 hover:bg-slate-800"
        >
          {copied ? `✓ ${t('strip.copied')}` : `⎘ ${t('strip.copy')}`}
        </button>
      </div>

      <Tabs tab={tab} onTab={setTab} problems={health.problems} warnings={health.warnings} />

      <div className="flex-1 overflow-y-auto">
        {tab === 'performance' ? <PerformanceTab perf={perf} /> : (
        <>
        <SummaryTiles health={health} />

        <div className="border-b border-slate-800 px-3 pb-1.5 pt-2">
          <HealthTimeline health={health} range={range} onRange={setRange} onPick={pick} />
        </div>

        {/* List header: counts, limits, filter (or the picked range). */}
        <div className="flex flex-wrap items-center gap-2 px-3 pb-1 pt-2 text-xs">
          {range ? (
            <>
              <span className="font-semibold tabular-nums text-slate-200">
                {fmtClock(range[0])} → {fmtClock(range[1])}
              </span>
              <span className="text-slate-600">·</span>
            </>
          ) : null}
          <CountsLabel t={t} problems={problems} warnings={warnings} />
          <LimitsPopover />
          {range && hidden > 0 && (
            <span className="text-slate-500">· {t('list.hidden', { count: hidden, n: fmtInteger(hidden) })}</span>
          )}
          <span className="ms-auto flex items-center gap-2">
            <span className="inline-flex overflow-hidden rounded border border-slate-700" role="group">
              {(['all', 'problem', 'warning'] as Filter[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setFilter(f)}
                  aria-pressed={filter === f}
                  className={`border-e border-slate-700 px-2.5 py-0.5 last:border-e-0 ${
                    filter === f ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:bg-slate-800'
                  }`}
                >
                  {t(f === 'all' ? 'list.filterAll' : f === 'problem' ? 'list.filterProblems' : 'list.filterWarnings')}
                </button>
              ))}
            </span>
          </span>
        </div>

        <div className="px-3 pb-4">
          <IssueTable
            health={health}
            issues={visible}
            range={range}
            openId={openId}
            onToggle={(id) => setOpenId((cur) => (cur === id ? null : id))}
          />
        </div>
        </>
        )}
      </div>
    </div>
  );
}

function Tabs({
  tab, onTab, problems, warnings,
}: { tab: HealthTab; onTab: (t: HealthTab) => void; problems: number; warnings: number }) {
  const { t } = useTranslation('health');
  const item = (id: HealthTab, icon: string, badges?: ReactNode) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === id}
      onClick={() => onTab(id)}
      data-testid={`health-tab-${id}`}
      className={`nh-tab flex items-center gap-1.5 rounded-t-md px-4 py-1.5 text-[13px] font-semibold ${
        tab === id ? 'nh-tab-on' : 'text-slate-300'
      }`}
    >
      <span aria-hidden>{icon}</span>
      {t(`tabs.${id}`)}
      {badges}
    </button>
  );
  const badge = (cls: string, n: number) => (
    <span className={`${cls} min-w-[18px] rounded px-1 text-center text-[10.5px] font-bold leading-4 tabular-nums`}>{fmtInteger(n)}</span>
  );
  return (
    <div className="nh-tabbar flex items-end gap-1.5 px-3 pt-2" role="tablist">
      {item('performance', '◔')}
      {item('issues', '⚠︎', (
        <>
          {problems > 0 && badge('nh-badge-problem', problems)}
          {warnings > 0 && badge('nh-badge-warning', warnings)}
        </>
      ))}
    </div>
  );
}

function CountsLabel({ t, problems, warnings }: { t: TFunction; problems: number; warnings: number }) {
  if (problems === 0 && warnings === 0) return <span className="text-slate-300">{t('allClear')}</span>;
  return (
    <span className="text-slate-200">
      <b className="font-semibold">{t('problems', { count: problems })}</b>
      <span className="text-slate-600"> · </span>
      {t('warnings', { count: warnings })}
    </span>
  );
}

// ---- Summary tiles --------------------------------------------------------------------------

const DOT: Record<Severity, string> = { problem: 'nh-dot-problem', warning: 'nh-dot-warning', info: 'nh-dot-info' };
const VALUE: Record<Severity, string> = { problem: 'nh-problem', warning: 'nh-warning', info: 'text-slate-100' };

function Tile({
  icon, label, severity, value, unit, sub, tip,
}: {
  icon: string; label: string; severity: Severity | null; value: string; unit?: string; sub: string; tip: string;
}) {
  return (
    <div className="min-w-0 border-e border-slate-800 px-3 py-2 last:border-e-0" title={wrapTip(tip)} data-testid="health-tile">
      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
        <span className={`nh-dot ${DOT[severity ?? 'info']}`} />
        <span aria-hidden>{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className={`text-2xl font-semibold leading-tight tabular-nums ${severity ? VALUE[severity] : 'text-slate-500'}`}>
        {value}
        {unit && <small className="ms-0.5 text-sm font-medium text-slate-400">{unit}</small>}
      </div>
      <div className="truncate text-[11px] text-slate-500">{sub}</div>
    </div>
  );
}

function SummaryTiles({ health }: { health: NightHealth }) {
  const { t } = useTranslation('health');
  const s = health.summary;
  const needs = t('tiles.needsDebug');
  return (
    <div className="grid grid-cols-4 border-b border-slate-800 lg:grid-cols-7" data-testid="health-summary">
      <Tile
        icon={CATEGORY_ICON.error} label={t('tiles.errors')} severity={s.errors?.severity ?? null}
        value={s.errors ? fmtInteger(s.errors.count) : '—'}
        sub={s.errors ? t('tiles.errorsSub', { count: s.errors.lines, n: fmtInteger(s.errors.lines) }) : needs}
        tip={t('tiles.errorsTip')}
      />
      <Tile
        icon={CATEGORY_ICON.capture} label={t('tiles.capture')} severity={s.capture?.severity ?? null}
        value={s.capture ? fmtInteger(s.capture.count) : '—'}
        sub={s.capture ? t('tiles.captureSub') : needs}
        tip={t('tiles.captureTip')}
      />
      <Tile
        icon={CATEGORY_ICON.lostStar} label={t('tiles.lostStar')} severity={s.lostStar?.severity ?? null}
        value={s.lostStar ? fmtNumber(s.lostStar.pct, 1) : '—'} unit={s.lostStar ? '%' : undefined}
        sub={s.lostStar ? t('tiles.lostStarSub', { count: s.lostStar.frames, n: fmtInteger(s.lostStar.frames) }) : '—'}
        tip={t('tiles.lostStarTip', { warn: LIMITS.lostWarnPct, problem: LIMITS.lostProblemPct })}
      />
      <Tile
        icon={CATEGORY_ICON.setup} label={t('tiles.backlash')} severity={s.backlash?.severity ?? null}
        value={s.backlash ? fmtInteger(s.backlash.ms) : '—'} unit={s.backlash ? 'ms' : undefined}
        sub={s.backlash
          ? t('tiles.backlashSub', { warn: LIMITS.backlashWarnMs, problem: LIMITS.backlashProblemMs })
          : t('tiles.notMeasured')}
        tip={t('tiles.backlashTip', { warn: LIMITS.backlashWarnMs, problem: LIMITS.backlashProblemMs })}
      />
      <Tile
        icon={CATEGORY_ICON.setup} label={t('tiles.calibration')} severity={s.calibration?.severity ?? null}
        value={s.calibration ? fmtInteger(s.calibration.completed) : '—'}
        unit={s.calibration ? `/ ${fmtInteger(s.calibration.total)}` : undefined}
        sub={s.calibration?.worstOrthoDeg != null
          ? t('tiles.calibrationSub', { deg: fmtNumber(s.calibration.worstOrthoDeg, 1) })
          : s.calibration ? t('tiles.calibrationSubNone') : '—'}
        tip={t('tiles.calibrationTip', { deg: LIMITS.orthoWarnDeg })}
      />
      <Tile
        icon={CATEGORY_ICON.app} label={t('tiles.app')} severity={s.app?.severity ?? null}
        value={s.app ? fmtInteger(s.app.refused) : '—'}
        sub={s.app ? t('tiles.appSub') : needs}
        tip={t('tiles.appTip')}
      />
      <Tile
        icon={CATEGORY_ICON.explained} label={t('tiles.explained')} severity={s.explained ? 'info' : null}
        value={s.explained ? fmtInteger(s.explained.lines) : '—'}
        sub={s.explained ? t('tiles.explainedSub') : needs}
        tip={t('tiles.explainedTip')}
      />
    </div>
  );
}

// ---- Limits ⓘ ---------------------------------------------------------------------------------

function LimitsPopover() {
  const { t } = useTranslation('health');
  const L = LIMITS;
  const rows: [string, string, string, string][] = [
    [t('limits.orthogonality'), `≤ ${L.orthoWarnDeg}°`, `> ${L.orthoWarnDeg}°`, '—'],
    [t('limits.backlash'), `≤ ${L.backlashWarnMs} ms`, `${L.backlashWarnMs} – ${L.backlashProblemMs} ms`, `> ${L.backlashProblemMs} ms`],
    [t('limits.calibration'), t('limits.done'), t('limits.incomplete'), t('limits.failed')],
    [t('limits.lostStar'), `< ${L.lostWarnPct}%`, `${L.lostWarnPct} – ${L.lostProblemPct}%`, `> ${L.lostProblemPct}%`],
    [t('limits.capture'), '—', t('limits.any'), '—'],
    [t('limits.app'), '—', t('limits.refused'), '—'],
    [t('limits.errors'), '—', '—', t('limits.any')],
  ];
  return (
    <InfoPopover
      ariaLabel={t('limits.title')}
      title={t('limits.title')}
      width={400}
      triggerClassName="nh-accent rounded border border-current px-1.5 py-0.5 text-[11px]"
    >
      <div className="mb-1.5 font-semibold">{t('limits.title')}</div>
      <table className="w-full table-fixed text-[11.5px]" data-testid="health-limits">
        <thead>
          <tr className="text-left text-[10px] uppercase tracking-wide text-slate-500">
            <th className="pb-1 font-semibold">{t('limits.check')}</th>
            <th className="w-[76px] pb-1 font-semibold"><span className="nh-dot nh-dot-info me-1" />{t('limits.ok')}</th>
            <th className="w-[96px] pb-1 font-semibold"><span className="nh-dot nh-dot-warning me-1" />{t('limits.warning')}</th>
            <th className="w-[80px] pb-1 font-semibold"><span className="nh-dot nh-dot-problem me-1" />{t('limits.problem')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r[0]} className="border-t border-slate-800">
              {r.map((c, k) => <td key={k} className={`py-1 ${k === 0 ? 'text-slate-200' : 'tabular-nums text-slate-400'}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </InfoPopover>
  );
}

// ---- Copy summary -----------------------------------------------------------------------------

function summaryText(
  t: TFunction, h: NightHealth, name: string, perf: NightPerformance | null, fmt: (v: number) => string,
): string {
  const out: string[] = [`${t('title')} · ${name}`];
  if (h.startMs != null && h.endMs != null) out.push(`${fmtDay(h.startMs)} ${fmtClock(h.startMs)} → ${fmtClock(h.endMs)}`);
  if (perf) {
    out.push(t('perf.summary', {
      total: fmt(perf.total), ra: fmt(perf.ra), dec: fmt(perf.dec),
      slope: perf.trend ? signed(fmt, perf.trend.slopePerHour) : '—',
      ratio: fmtRatio(perf.balance.ratio), guided: fmtDuration(perf.guidedAllSec),
      counted: fmtInteger(perf.counted.length), sections: fmtInteger(perf.sections.length),
    }));
  }
  out.push(h.problems === 0 && h.warnings === 0
    ? t('allClear')
    : `${t('problems', { count: h.problems })} · ${t('warnings', { count: h.warnings })}`);
  out.push('');
  const mark: Record<Severity, string> = { problem: '[!]', warning: '[~]', info: '[ ]' };
  for (const i of h.issues) {
    const sec = sectionsText(i.sections);
    out.push(`${mark[i.severity]} ${CATEGORY_ICON[i.category]} ${issueName(t, i)} — ${issueCount(t, i)} — ${issueWhen(i.times)}${sec !== '—' ? ` — §${sec}` : ''}`);
  }
  return out.join('\n');
}

