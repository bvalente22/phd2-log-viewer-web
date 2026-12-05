import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLogStore } from '../../state/logStore';
import { useViewStore, type PerfTiles } from '../../state/viewStore';
import {
  useNightHealthStore, type PerfPer, type PerfShow, type PerfTrend,
} from '../../state/nightHealthStore';
import { raDecColors } from '../../themes';
import { fmtDuration, fmtInteger, wrapTip } from '../../i18n/format';
import { InfoPopover } from './InfoPopover';
import { BAND_TEXT, BalanceGlyph, NightStats, balanceWords, fmtRatio } from './NightStats';
import { PerformanceChart } from './PerformanceChart';
import type { NightPerformance } from './nightPerformance';
import { signed, trendArrow, useRmsFormat } from './useNightPerformance';

/**
 * Night health → Performance: guiding RMS across every guide section of the
 * night. Key numbers first (Total big, then RA, Dec, the trend, the RA vs Dec
 * balance, the guiding time), then the chart, then the night's statistics.
 */
export function PerformanceTab({ perf }: { perf: NightPerformance | null }) {
  const { t } = useTranslation('health');
  const fmt = useRmsFormat();
  const arcsec = useViewStore((s) => s.scaleMode === 'ARCSEC');
  const swap = useViewStore((s) => s.swapRaDec);
  const tiles = useViewStore((s) => s.perfTiles);
  const toggleTile = useViewStore((s) => s.togglePerfTile);
  const { perfTrend, perfPer, perfShow, setPerf } = useNightHealthStore();
  const selectSection = useLogStore((s) => s.selectSection);

  if (!perf) {
    return <p className="px-3 py-4 text-sm text-slate-400" data-testid="perf-none">{t('perf.none')}</p>;
  }
  const { ra: raColor, dec: decColor } = raDecColors(swap);
  const first = perf.counted[0];
  const last = perf.counted[perf.counted.length - 1];
  const slope = perf.trend?.slopePerHour ?? null;
  const arrow = slope == null ? '' : trendArrow(slope);
  const shown = perf.sections.length;
  const b = perf.balance;

  return (
    <div data-testid="perf-tab">
      <div className="flex border-b border-slate-800" data-testid="perf-summary">
        <div className={`grid min-w-0 flex-1 ${TILE_COLS[3 + Object.values(tiles).filter(Boolean).length]}`}>
        {tiles.total && (
          <Tile swatch="var(--nh-total)" label={t('perf.total')} value={fmt(perf.total)} big sub={t('perf.totalSub')} />
        )}
        {tiles.ra && <Tile swatch={raColor} label={t('perf.ra')} value={fmt(perf.ra)} />}
        {tiles.dec && <Tile swatch={decColor} label={t('perf.dec')} value={fmt(perf.dec)} />}
        <Tile
          label={t('perf.trend')}
          value={slope == null ? '—' : `${arrow} ${signed(fmt, slope)}/h`}
          sub={perf.trend
            ? t('perf.trendSub', { from: fmt(perf.trend.at(first.startMs)), to: fmt(perf.trend.at(last.endMs)) })
            : undefined}
          tip={t('perf.trendTip')}
        />
        <Tile
          label={t('perf.balance')}
          icon={<BalanceGlyph ra={perf.ra} dec={perf.dec} size={18} />}
          value={fmtRatio(b.ratio)}
          valueClass={BAND_TEXT[b.band]}
          sub={balanceWords(t, b)}
          tip={t('perf.balanceTip')}
        />
        <Tile
          label={t('perf.guideTime')}
          value={fmtDuration(perf.guidedAllSec)}
          sub={t('perf.guideTimeSub', { time: fmtDuration(perf.guidedSec) })}
        />
        </div>
        {/* Which RMS tiles to show; remembered like the other view settings. */}
        <div
          className="flex flex-none flex-col justify-center gap-0.5 border-s border-slate-800 px-1.5 py-1"
          role="group"
          aria-label={t('perf.tiles')}
          data-testid="perf-tile-toggles"
        >
          {([['total', 'var(--nh-total)'], ['ra', raColor], ['dec', decColor]] as [keyof PerfTiles, string][]).map(([k, c]) => (
            <button
              key={k}
              type="button"
              onClick={() => toggleTile(k)}
              aria-pressed={tiles[k]}
              title={t(tiles[k] ? 'perf.tileHide' : 'perf.tileShow', { name: t(`perf.${k}`) })}
              data-testid={`perf-tile-toggle-${k}`}
              className={`flex items-center gap-1 rounded px-1.5 text-[10px] leading-4 ${
                tiles[k] ? 'bg-slate-800 text-slate-200' : 'text-slate-500 line-through hover:text-slate-300'
              }`}
            >
              <span className="inline-block h-[3px] w-2.5 rounded" style={{ backgroundColor: c, opacity: tiles[k] ? 1 : 0.4 }} />
              {t(`perf.${k}`)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 pb-1 pt-2 text-xs text-slate-400">
        <span>{t('perf.show')}</span>
        <span className="inline-flex overflow-hidden rounded border border-slate-700" role="group">
          {([['total', 'var(--nh-total)'], ['ra', raColor], ['dec', decColor]] as [keyof PerfShow, string][]).map(([k, c]) => (
            <SegButton
              key={k}
              on={perfShow[k]}
              onClick={() => setPerf({ perfShow: { ...perfShow, [k]: !perfShow[k] } })}
            >
              <span className="inline-block h-[3px] w-3 rounded" style={{ backgroundColor: c }} />
              {t(`perf.${k}`)}
            </SegButton>
          ))}
        </span>
        <span>{t('perf.trendLabel')}</span>
        <Segmented<PerfTrend>
          value={perfTrend}
          onChange={(v) => setPerf({ perfTrend: v })}
          options={[['off', t('perf.trendOff')], ['straight', t('perf.trendStraight')], ['smooth', t('perf.trendSmooth')]]}
        />
        <span>{t('perf.per')}</span>
        <Segmented<PerfPer>
          value={perfPer}
          onChange={(v) => setPerf({ perfPer: v })}
          options={[['section', t('perf.perSection')], ['bin', t('perf.perBin')]]}
        />
        <span className="ms-auto">
          {t('perf.counted', { counted: fmtInteger(perf.counted.length), total: fmtInteger(shown) })}
        </span>
        <WhatCounts perf={perf} />
      </div>

      <div className="px-3 pb-4 pt-1">
        <PerformanceChart
          perf={perf}
          show={perfShow}
          trend={perfTrend}
          per={perfPer}
          unit={arcsec ? 'arc-sec' : 'px'}
          fmt={fmt}
          onOpenSection={(n) => selectSection(n - 1)}
        />
      </div>

      <NightStats perf={perf} onOpenSection={(n) => selectSection(n - 1)} />
    </div>
  );
}

/** Summary grid columns for 3–6 visible tiles (static class names for Tailwind). */
const TILE_COLS: Record<number, string> = {
  3: 'grid-cols-3',
  4: 'grid-cols-2 lg:grid-cols-4',
  5: 'grid-cols-3 lg:grid-cols-5',
  6: 'grid-cols-3 lg:grid-cols-6',
};

function Tile({
  label, value, sub, tip, swatch, big, icon, valueClass,
}: {
  label: string; value: string; sub?: string; tip?: string; swatch?: string; big?: boolean;
  icon?: ReactNode; valueClass?: string;
}) {
  return (
    <div className="min-w-0 border-e border-slate-800 px-3 py-2 last:border-e-0" title={tip ? wrapTip(tip) : undefined} data-testid="perf-tile">
      <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
        {swatch && <span className="inline-block h-[3px] w-3 rounded" style={{ backgroundColor: swatch }} />}
        <span className="truncate">{label}</span>
      </div>
      <div className={`flex items-center gap-1.5 ${big ? 'text-3xl' : 'text-2xl'} font-semibold leading-tight tabular-nums ${valueClass || 'text-slate-100'}`}>
        {icon}
        <span className="truncate">{value}</span>
      </div>
      <div className="truncate text-[11px] text-slate-500">{sub ?? ' '}</div>
    </div>
  );
}

function SegButton({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={`inline-flex items-center gap-1.5 border-e border-slate-700 px-2.5 py-0.5 last:border-e-0 ${
        on ? 'bg-slate-700 text-slate-100' : 'text-slate-400 hover:bg-slate-800'
      }`}
    >
      {children}
    </button>
  );
}

function Segmented<T extends string>({
  value, onChange, options,
}: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <span className="inline-flex overflow-hidden rounded border border-slate-700" role="group">
      {options.map(([v, label]) => (
        <SegButton key={v} on={value === v} onClick={() => onChange(v)}>{label}</SegButton>
      ))}
    </span>
  );
}

function WhatCounts({ perf }: { perf: NightPerformance }) {
  const { t } = useTranslation('health');
  const L = perf.leftOut;
  const rows: [string, string][] = [
    [t('perf.leftShort'), fmtInteger(L.short)],
    [t('perf.leftGa'), fmtInteger(L.ga)],
    [t('perf.leftZero'), fmtInteger(L.zero)],
    [t('perf.leftCal'), fmtInteger(L.calibrations)],
    [t('perf.leftEdits'), `${t('perf.used')} ✎`],
  ];
  return (
    <InfoPopover
      ariaLabel={t('perf.whatCounts')}
      label={t('perf.whatCounts')}
      title={t('perf.leftOutTitle')}
      width={320}
      triggerClassName="nh-accent rounded border border-current px-1.5 py-0.5 text-[11px]"
    >
      <div className="mb-1.5 font-semibold">{t('perf.leftOutTitle')}</div>
      <table className="w-full text-[11.5px]" data-testid="perf-left-out">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k} className="border-t border-slate-800">
              <td className="py-1 text-slate-200">{k}</td>
              <td className="py-1 text-end tabular-nums text-slate-400">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1.5 text-[11px] text-slate-500">{t('perf.gaNote')}</div>
    </InfoPopover>
  );
}
