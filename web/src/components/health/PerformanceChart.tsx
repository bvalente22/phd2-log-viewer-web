import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useViewStore } from '../../state/viewStore';
import type { PerfPer, PerfShow, PerfTrend } from '../../state/nightHealthStore';
import { raDecColors } from '../../themes';
import { fmtDuration, fmtInteger, fmtNumber } from '../../i18n/format';
import { fmtClock } from './healthText';
import {
  robustFit, smoothTrend, type NightPerformance, type PerfSection, type TrendPoint,
} from './nightPerformance';
import { signed } from './useNightPerformance';

/**
 * Guiding RMS over the night: one dot per counted section (or 10-minute block),
 * sized by its frame count, at its mid-time. Total is a filled dot; RA and Dec
 * are hollow rings in their trace colours. Dashed lines show the trend. Quiet
 * context underneath: calibrations (◆), pier flips, and the sections left out.
 * Hover for a point's numbers; click a section's dot to open that section.
 */

type Axis = 'total' | 'ra' | 'dec';
interface Point {
  startMs: number;
  endMs: number;
  t: number;
  frames: number;
  ra: number;
  dec: number;
  total: number;
  section: PerfSection | null;
}

const PAD_L = 44;
const PAD_R = 62;
const PAD_T = 16;
const H = 260;
const AXIS_H = 18;
const TICK_STEPS = [15, 30, 60, 120, 180].map((m) => m * 60_000);

export function PerformanceChart({
  perf, show, trend, per, unit, fmt, onOpenSection,
}: {
  perf: NightPerformance;
  show: PerfShow;
  trend: PerfTrend;
  per: PerfPer;
  unit: string;
  fmt: (v: number) => string;
  onOpenSection: (sectionNo: number) => void;
}) {
  const { t } = useTranslation('health');
  const swap = useViewStore((s) => s.swapRaDec);
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [hover, setHover] = useState<{ i: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(360, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const points: Point[] = useMemo(() => (per === 'section'
    ? perf.counted.map((s) => ({ ...s, t: (s.startMs + s.endMs) / 2, section: s }))
    : perf.bins.map((b) => ({ ...b, t: (b.startMs + b.endMs) / 2, section: null }))), [perf, per]);

  const { ra: raColor, dec: decColor } = raDecColors(swap);
  const color: Record<Axis, string> = { total: 'var(--nh-total)', ra: raColor, dec: decColor };
  const axes = (['total', 'ra', 'dec'] as Axis[]).filter((a) => show[a]);

  const t0 = perf.startMs;
  const t1 = Math.max(perf.endMs, t0 + 60_000);
  const R = width - PAD_R;
  const X = (ms: number) => PAD_L + ((ms - t0) / (t1 - t0)) * (R - PAD_L);
  const maxV = Math.max(0.1, ...points.map((p) => Math.max(...(axes.length ? axes : ['total' as Axis]).map((a) => p[a])))) * 1.12;
  const step = niceStep(maxV);
  const yMax = Math.ceil(maxV / step) * step;
  const Y = (v: number) => PAD_T + (H - PAD_T) * (1 - Math.min(v, yMax) / yMax);
  const maxFrames = Math.max(1, ...points.map((p) => p.frames));
  const radius = (p: Point) => 2.5 + Math.sqrt(p.frames / maxFrames) * 6.5;

  const tickStep = TICK_STEPS.find((s) => (t1 - t0) / s <= Math.max(3, (R - PAD_L) / 90)) ?? TICK_STEPS.at(-1)!;
  const ticks: number[] = [];
  for (let m = Math.ceil(t0 / tickStep) * tickStep; m <= t1; m += tickStep) ticks.push(m);
  const yTicks: number[] = [];
  for (let v = 0; v <= yMax + 1e-9; v += step) yTicks.push(v);
  const decimals = step < 0.1 ? 2 : step < 1 ? 1 : 0;

  const marks: ReactNode[] = [];
  const slopeLabels: { axis: Axis; text: string; y: number }[] = [];
  // Trend lines first, under the dots.
  if (trend !== 'off' && points.length >= 2) {
    const a0 = points[0].startMs;
    const a1 = points[points.length - 1].endMs;
    for (const a of axes) {
      const pts: TrendPoint[] = points.map((p) => ({ t: p.t, v: p[a], w: p.frames }));
      let line: [number, number][] = [];
      let label: string | null = null;
      if (trend === 'straight') {
        const f = robustFit(pts);
        if (f) {
          line = [[a0, f.at(a0)], [a1, f.at(a1)]];
          label = `${signed(fmt, f.slopePerHour)}/h`;
        }
      } else {
        line = smoothTrend(pts, a0, a1);
      }
      if (line.length < 2) continue;
      const d = line.map(([ms, v], k) => `${k ? 'L' : 'M'}${X(ms).toFixed(1)},${Y(Math.max(0, v)).toFixed(1)}`).join('');
      marks.push(
        <path key={`trend-${a}`} d={d} fill="none" stroke={color[a]} strokeWidth={a === 'total' ? 2.2 : 1.4}
          strokeDasharray="7 4" opacity={0.9} className="pointer-events-none" />,
      );
      if (label) slopeLabels.push({ axis: a, text: label, y: Y(Math.max(0, line[line.length - 1][1])) + 4 });
    }
  }
  // Slope labels sit at the lines' right ends; push them apart where lines meet.
  slopeLabels.sort((p, q) => p.y - q.y);
  for (let k = 1; k < slopeLabels.length; k++) {
    slopeLabels[k].y = Math.max(slopeLabels[k].y, slopeLabels[k - 1].y + 12);
  }
  for (const l of slopeLabels) {
    marks.push(
      <text key={`slope-${l.axis}`} x={R + 6} y={l.y} fontSize={10.5} fontWeight={600}
        fill={color[l.axis]} className="pointer-events-none">{l.text}</text>,
    );
  }
  for (const a of ['dec', 'ra'] as const) {
    if (!show[a]) continue;
    points.forEach((p, i) => marks.push(
      <circle key={`${a}${i}`} cx={X(p.t)} cy={Y(p[a])} r={Math.max(2, radius(p) * 0.55)} fill="none"
        stroke={color[a]} strokeWidth={1.3} opacity={0.85} className="pointer-events-none" />,
    ));
  }
  if (show.total) {
    points.forEach((p, i) => marks.push(
      <circle key={`t${i}`} cx={X(p.t)} cy={Y(p.total)} r={radius(p)} fill="var(--nh-total)" opacity={0.85}
        className="pointer-events-none" />,
    ));
  }

  const nearest = (clientX: number): number | null => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box || points.length === 0) return null;
    const x = clientX - box.left;
    let best = -1;
    let dist = Infinity;
    points.forEach((p, i) => {
      const d = Math.abs(X(p.t) - x);
      if (d < dist) { dist = d; best = i; }
    });
    return dist <= 24 ? best : null;
  };
  const hp = hover ? points[hover.i] : null;

  return (
    <div ref={boxRef} className="relative w-full select-none" data-testid="perf-chart">
      <svg
        width={width}
        height={H + AXIS_H}
        className={`block ${per === 'section' && hp ? 'cursor-pointer' : ''}`}
        onMouseMove={(e) => {
          const i = nearest(e.clientX);
          const box = boxRef.current!.getBoundingClientRect();
          setHover(i == null ? null : { i, x: e.clientX - box.left, y: e.clientY - box.top });
        }}
        onMouseLeave={() => setHover(null)}
        onClick={(e) => {
          const i = nearest(e.clientX);
          const s = i == null ? null : points[i].section;
          if (s) onOpenSection(s.sectionNo);
        }}
      >
        <text x={PAD_L - 6} y={PAD_T - 6} textAnchor="end" fontSize={10} fill="currentColor" className="text-slate-500">{unit}</text>
        {yTicks.map((v) => (
          <g key={`y${v}`}>
            <line x1={PAD_L} x2={R} y1={Y(v)} y2={Y(v)} stroke="var(--nh-quiet)" strokeOpacity={0.25} />
            <text x={PAD_L - 6} y={Y(v) + 3.5} textAnchor="end" fontSize={10} fill="currentColor" className="text-slate-500">
              {fmtNumber(v, decimals)}
            </text>
          </g>
        ))}
        {ticks.map((m) => (
          <g key={`x${m}`}>
            <line x1={X(m)} x2={X(m)} y1={PAD_T} y2={H} stroke="var(--nh-quiet)" strokeOpacity={0.25} strokeDasharray="2 3" />
            <text x={X(m)} y={H + 14} textAnchor="middle" fontSize={10} fill="currentColor" className="text-slate-500">{fmtClock(m)}</text>
          </g>
        ))}
        {perf.flipsMs.map((ms, k) => (
          <g key={`f${ms}`} className="pointer-events-none">
            <line x1={X(ms)} x2={X(ms)} y1={PAD_T} y2={H} stroke="var(--nh-quiet)" strokeDasharray="1 3" />
            {/* One label for flips close together (a flip back and forth). */}
            {(k === 0 || X(ms) - X(perf.flipsMs[k - 1]) > 40) && (
              <text x={X(ms) + 3} y={PAD_T + 8} fontSize={9.5} fill="var(--nh-quiet)">⇋ {t('perf.flip')}</text>
            )}
          </g>
        ))}
        {perf.calibrationsMs.map((ms) => (
          <text key={`c${ms}`} x={X(ms)} y={H - 3} textAnchor="middle" fontSize={9} fill="var(--nh-quiet)">
            <title>{`${t('perf.calibration')} · ${fmtClock(ms)}`}</title>◆
          </text>
        ))}
        {perf.sections.filter((s) => s.leftOut).map((s) => (
          <rect key={`o${s.sessionIdx}`} x={X(s.startMs) - 0.75} y={H - 14} width={1.5} height={6} fill="var(--nh-quiet)" opacity={0.7}>
            <title>{t('perf.notCounted', { n: s.sectionNo })}</title>
          </rect>
        ))}
        {marks}
        {hp && show.total && (
          <circle cx={X(hp.t)} cy={Y(hp.total)} r={radius(hp) + 2.5} fill="none" stroke="var(--nh-accent)" strokeWidth={1.5}
            className="pointer-events-none" />
        )}
      </svg>
      {hp && hover && (
        <div
          className="pointer-events-none absolute z-10 whitespace-nowrap rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 shadow-lg"
          style={{ left: Math.min(hover.x + 14, Math.max(0, width - 300)), top: Math.min(hover.y + 12, H - 40) }}
          data-testid="perf-tip"
        >
          <div>
            {hp.section && <b className="me-1">§{hp.section.sectionNo}</b>}
            <span className="tabular-nums">{fmtClock(hp.startMs)} – {fmtClock(hp.endMs)}</span>
            <span className="text-slate-500">
              {' · '}{hp.section ? fmtDuration(hp.section.guidedSec) : t('perf.block')}
              {' · '}{t('perf.frames', { count: hp.frames, n: fmtInteger(hp.frames) })}
            </span>
            {hp.section?.edited && <span className="text-slate-500"> · ✎ {t('perf.edited')}</span>}
          </div>
          <div className="tabular-nums">
            {t('perf.total')} <b>{fmt(hp.total)}</b>
            <span className="ms-2" style={{ color: raColor }}>{t('perf.ra')}</span> <b>{fmt(hp.ra)}</b>
            <span className="ms-2" style={{ color: decColor }}>{t('perf.dec')}</span> <b>{fmt(hp.dec)}</b>
          </div>
          {hp.section && <div className="text-slate-500">{t('perf.open')}</div>}
        </div>
      )}
    </div>
  );
}

/** A round y-axis step giving 3–6 gridlines up to `max`. */
function niceStep(max: number): number {
  const raw = max / 5;
  const p = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 2.5, 5, 10]) if (raw <= m * p) return m * p;
  return 10 * p;
}
