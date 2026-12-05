import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useViewStore } from '../../state/viewStore';
import { raDecColors } from '../../themes';
import { fmtDuration, fmtInteger, fmtNumber, wrapTip } from '../../i18n/format';
import type { Band } from '../guidingMetric';
import { fmtClock } from './healthText';
import type { AxisRms, Balance, NightPerformance, PerfSection } from './nightPerformance';
import { useRmsFormat } from './useNightPerformance';

/** Text colour per Aspect Ratio band: colour only when something is off. */
export const BAND_TEXT: Record<Band, string> = { green: '', yellow: 'nh-warning', red: 'nh-problem' };

/** "1.38×", or "—" when there's nothing to compare. */
export const fmtRatio = (r: number | null) => (r == null ? '—' : `${fmtNumber(r, 2)}×`);

/** "Dec worse · slight elongation", "Balanced · round stars". */
export function balanceWords(t: TFunction, b: Balance): string {
  if (b.ratio == null) return '';
  const head = b.band === 'green'
    ? t('perf.balanceRound')
    : t('perf.balanceWorse', { axis: t(`perf.${b.worse}`) });
  return `${head} · ${t(`perf.verdict_${b.band}`)}`;
}

/**
 * The guiding error's shape: an ellipse as wide as the RA RMS and as tall as
 * the Dec RMS (RA across, Dec up, as the Image Impact tab draws it). Drawn in
 * the current text colour, so it takes the severity colour of its value.
 */
export function BalanceGlyph({ ra, dec, size, axes }: { ra: number; dec: number; size: number; axes?: boolean }) {
  const c = size / 2;
  const R = c - 1.5;
  const k = R / Math.max(ra, dec, 1e-9);
  const rx = Math.max(1.5, ra * k);
  const ry = Math.max(1.5, dec * k);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="flex-none" aria-hidden>
      {axes && (
        <g stroke="currentColor" opacity={0.2}>
          <line x1={0} y1={c} x2={size} y2={c} />
          <line x1={c} y1={0} x2={c} y2={size} />
        </g>
      )}
      <ellipse cx={c} cy={c} rx={rx} ry={ry} fill="currentColor" fillOpacity={0.15} stroke="currentColor" strokeWidth={1.5} />
    </svg>
  );
}

/**
 * Night statistics, under the chart: the RMS three ways plus the lowest and
 * highest sections, the RA vs Dec balance, and where the guiding time went.
 */
export function NightStats({ perf, onOpenSection }: { perf: NightPerformance; onOpenSection: (n: number) => void }) {
  const { t } = useTranslation('health');
  return (
    <section className="border-t border-slate-800 px-3 pb-3 pt-2" data-testid="perf-stats">
      <h3 className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{t('perf.stats')}</h3>
      <div className="grid gap-x-8 gap-y-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)]">
        <RmsTable perf={perf} onOpenSection={onOpenSection} />
        <BalancePanel perf={perf} />
        <GuidingPanel perf={perf} />
      </div>
    </section>
  );
}

function RmsTable({ perf, onOpenSection }: { perf: NightPerformance; onOpenSection: (n: number) => void }) {
  const { t } = useTranslation('health');
  const fmt = useRmsFormat();
  const swap = useViewStore((s) => s.swapRaDec);
  const { ra: raColor, dec: decColor } = raDecColors(swap);
  const cells = (v: AxisRms, strong?: boolean) => (
    <>
      <td className={`py-1 ps-3 text-end ${strong ? 'font-semibold text-slate-100' : 'text-slate-200'}`}>{fmt(v.total)}</td>
      <td className="py-1 ps-3 text-end text-slate-400">{fmt(v.ra)}</td>
      <td className="py-1 ps-3 text-end text-slate-400">{fmt(v.dec)}</td>
    </>
  );
  const sectionRow = (label: string, s: PerfSection, id: string) => (
    <tr key={id} className="border-t border-slate-800">
      <td className="py-1 text-slate-300">{label}</td>
      <td className="py-1 ps-2">
        <button
          type="button"
          onClick={() => onOpenSection(s.sectionNo)}
          title={t('perf.open')}
          className="nh-accent whitespace-nowrap hover:underline"
          data-testid={`perf-stat-${id}`}
        >
          {t('perf.statSection', { n: s.sectionNo, at: fmtClock(s.startMs) })} ›
        </button>
      </td>
      {cells(s)}
    </tr>
  );
  const head = (label: string, color: string) => (
    <th className="pb-1 ps-3 text-end font-normal">
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-[3px] w-2.5 rounded" style={{ backgroundColor: color }} />
        {label}
      </span>
    </th>
  );
  return (
    <table className="w-full text-xs tabular-nums" data-testid="perf-stat-rms">
      <thead>
        <tr className="text-[11px] text-slate-500">
          <th className="pb-1 text-start font-normal">{t('perf.statRms')}</th>
          <th />
          {head(t('perf.total'), 'var(--nh-total)')}
          {head(t('perf.ra'), raColor)}
          {head(t('perf.dec'), decColor)}
        </tr>
      </thead>
      <tbody>
        <tr className="border-t border-slate-800" title={wrapTip(t('perf.statNightTip'))}>
          <td className="py-1 text-slate-300" colSpan={2}>{t('perf.statNight')}</td>
          {cells(perf, true)}
        </tr>
        <tr className="border-t border-slate-800">
          <td className="py-1 text-slate-300" colSpan={2}>{t('perf.statMean')}</td>
          {cells(perf.mean)}
        </tr>
        <tr className="border-t border-slate-800">
          <td className="py-1 text-slate-300" colSpan={2}>{t('perf.statMedian')}</td>
          {cells(perf.median)}
        </tr>
        {sectionRow(t('perf.statLowest'), perf.best, 'lowest')}
        {sectionRow(t('perf.statHighest'), perf.worst, 'highest')}
      </tbody>
    </table>
  );
}

function BalancePanel({ perf }: { perf: NightPerformance }) {
  const { t } = useTranslation('health');
  const fmt = useRmsFormat();
  const b = perf.balance;
  return (
    <div className="min-w-0 text-xs" title={wrapTip(t('perf.balanceTip'))} data-testid="perf-stat-balance">
      <div className="text-[11px] text-slate-500">{t('perf.balance')}</div>
      <div className={`mt-1 flex items-center gap-3 ${BAND_TEXT[b.band] || 'text-slate-300'}`}>
        <BalanceGlyph ra={perf.ra} dec={perf.dec} size={52} axes />
        <div className="min-w-0">
          <div className="text-2xl font-semibold leading-tight tabular-nums">{fmtRatio(b.ratio)}</div>
          <div className="text-[11px]">{balanceWords(t, b)}</div>
        </div>
      </div>
      <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500">
        <div className="tabular-nums">{t('perf.ra')} {fmt(perf.ra)} · {t('perf.dec')} {fmt(perf.dec)}</div>
        {b.ratio != null && (
          <div>{t('perf.balanceSplit', { ra: fmtInteger(b.raWorse), dec: fmtInteger(b.decWorse) })}</div>
        )}
        {b.elongated.length > 0 && (
          <div
            className="nh-problem"
            title={wrapTip(t('perf.elongatedTip', { list: b.elongated.map((no) => `§${no}`).join(', ') }))}
            data-testid="perf-stat-elongated"
          >
            {t('perf.elongated', { count: b.elongated.length, n: fmtInteger(b.elongated.length) })}
          </div>
        )}
      </div>
    </div>
  );
}

function GuidingPanel({ perf }: { perf: NightPerformance }) {
  const { t } = useTranslation('health');
  const spanSec = Math.max(0, (perf.endMs - perf.startMs) / 1000);
  const share = spanSec > 0 ? Math.min(1, perf.guidedAllSec / spanSec) : null;
  const row = (label: string, value: ReactNode, tip?: string) => (
    <div className="flex justify-between gap-3 border-t border-slate-800 py-1" title={tip ? wrapTip(tip) : undefined}>
      <span className="text-slate-400">{label}</span>
      <span className="truncate text-end tabular-nums text-slate-200">{value}</span>
    </div>
  );
  return (
    <div className="min-w-0 text-xs" data-testid="perf-stat-guiding">
      <div className="text-[11px] text-slate-500">{t('perf.guideTime')}</div>
      <div className="mb-1 text-2xl font-semibold leading-tight tabular-nums text-slate-100">{fmtDuration(perf.guidedAllSec)}</div>
      {row(t('perf.guideCounted'), fmtDuration(perf.guidedSec))}
      {row(t('perf.guideLeftOut'), fmtDuration(Math.max(0, perf.guidedAllSec - perf.guidedSec)))}
      {row(t('perf.guideSpan'), t('perf.guideSpanValue', {
        from: fmtClock(perf.startMs), to: fmtClock(perf.endMs), dur: fmtDuration(spanSec),
      }))}
      {share != null && row(t('perf.guideShare'), t('perf.percent', { n: fmtInteger(Math.round(share * 100)) }), t('perf.guideShareTip'))}
    </div>
  );
}
