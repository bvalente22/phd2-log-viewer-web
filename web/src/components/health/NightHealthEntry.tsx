import { useTranslation } from 'react-i18next';
import type { Category, HealthIssue, NightHealth, Severity } from '../../parser/health';
import { useLogStore } from '../../state/logStore';
import { useNightHealth, useNightHealthStore } from '../../state/nightHealthStore';
import { fmtInteger, wrapTip } from '../../i18n/format';
import { CATEGORY_ICON, issueName } from './healthText';
import { trendArrow, useNightPerformance, useRmsFormat } from './useNightPerformance';

/** Sidebar card that opens Night health, with the night's RMS and problem / warning counts. */
export function NightHealthEntry() {
  const { t } = useTranslation('health');
  const health = useNightHealth();
  const open = useNightHealthStore((s) => s.open);
  const setOpen = useNightHealthStore((s) => s.setOpen);
  const reading = useNightHealthStore((s) => s.status === 'loading');
  const log = useLogStore((s) => s.log);
  const perf = useNightPerformance();
  const fmtRms = useRmsFormat();
  if (!log || !health) return null;
  const slope = perf?.trend?.slopePerHour ?? 0;
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      title={wrapTip(t('entry.tooltip'))}
      aria-pressed={open}
      data-testid="night-health-entry"
      className={`nh block w-full border-b border-slate-800 px-3 py-2 text-start text-xs ${
        open ? 'bg-slate-800 text-sky-300' : 'text-slate-200 hover:bg-slate-800'
      }`}
    >
      <span className="flex items-center gap-1.5">
        <span className="nh-accent" aria-hidden>☾</span>
        <span className="font-medium">{t('title')}</span>
        <span className="ms-auto text-slate-500" aria-hidden>›</span>
      </span>
      {perf && (
        <span className="mt-0.5 flex items-center gap-1 text-[11px]" title={wrapTip(t('entry.rmsTooltip'))} data-testid="night-health-rms">
          <span className="tabular-nums text-slate-300">{t('entry.rms', { value: fmtRms(perf.total) })}</span>
          <span className="text-slate-500" aria-hidden>{trendArrow(slope)}</span>
        </span>
      )}
      <span className="mt-1 flex flex-wrap items-center gap-1">
        {health.problems > 0 && (
          <span className="nh-chip-problem rounded border px-1.5 text-[10px] font-semibold leading-4">
            {t('problems', { count: health.problems })}
          </span>
        )}
        {health.warnings > 0 && (
          <span className="nh-chip-warning rounded border px-1.5 text-[10px] font-semibold leading-4">
            {t('warnings', { count: health.warnings })}
          </span>
        )}
        {health.problems === 0 && health.warnings === 0 && (
          <span className="text-[10px] text-slate-400">{t('allClear')}</span>
        )}
        {reading && <span className="text-[10px] text-slate-500">{t('entry.reading')}</span>}
      </span>
    </button>
  );
}

interface Chip { category: Category; severity: Severity; text: string; tip: string }

const CHIP_ORDER: Category[] = ['error', 'capture', 'setup', 'lostStar', 'app'];

/** Per-section chips: one per category with a problem or warning in that section. */
export function sectionChips(
  health: NightHealth | null, section: number, name: (i: HealthIssue) => string,
): Chip[] {
  if (!health) return [];
  const chips: Chip[] = [];
  for (const category of CHIP_ORDER) {
    const hits = health.issues.filter((i) =>
      i.category === category && i.severity !== 'info' && (i.sectionCounts[section] ?? 0) > 0);
    if (hits.length === 0) continue;
    const severity: Severity = hits.some((i) => i.severity === 'problem') ? 'problem' : 'warning';
    const backlash = hits.find((i) => i.kind === 'backlash');
    const n = hits.reduce((s, i) => s + (i.sectionCounts[section] ?? 0), 0);
    const text = backlash && hits.length === 1
      ? `${fmtInteger(backlash.value ?? 0)} ms`
      : fmtInteger(n);
    chips.push({
      category, severity, text: `${CATEGORY_ICON[category]} ${text}`,
      tip: hits.map((i) => name(i)).join(' · '),
    });
  }
  return chips;
}

export function SectionHealthChips({ section }: { section: number }) {
  const { t } = useTranslation('health');
  const health = useNightHealth();
  const chips = sectionChips(health, section, (i) => issueName(t, i));
  if (chips.length === 0) return null;
  return (
    <>
      {chips.map((c) => (
        <span
          key={c.category}
          className={`nh nh-chip-${c.severity} inline-flex items-center rounded border px-1 py-0 text-[9px] font-semibold leading-tight tabular-nums`}
          title={wrapTip(c.tip)}
          data-testid="section-health-chip"
        >
          {c.text}
        </span>
      ))}
    </>
  );
}
