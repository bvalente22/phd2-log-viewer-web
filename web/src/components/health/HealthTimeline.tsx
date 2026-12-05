import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { HealthIssue, NightHealth, Severity } from '../../parser/health';
import { fmtClock, fmtClockSec, issueName, issueWhen } from './healthText';

/**
 * The night at a glance: what PHD2 was doing (activity) and where each kind of
 * issue happened, one lane per category. Grey is activity / info; colour is
 * severity only. Drag across it to pick a time range for the issue list
 * (Reset or a double-click clears it); click a mark to open its row.
 */
export type TimeRange = [number, number];

const LABEL_W = 96;
const TICK_STEPS = [10, 15, 30, 60, 120, 180].map((m) => m * 60_000);
const MAX_MARKS = 400;

const sevFill = (s: Severity) =>
  s === 'problem' ? 'var(--nh-problem)' : s === 'warning' ? 'var(--nh-warn)' : 'var(--nh-quiet)';

interface Lane { key: 'activity' | 'errors' | 'capture' | 'lostStar' | 'setup' | 'app'; h: number }

export function HealthTimeline({
  health, range, onRange, onPick,
}: {
  health: NightHealth;
  range: TimeRange | null;
  onRange: (r: TimeRange | null) => void;
  onPick: (issueId: string) => void;
}) {
  const { t } = useTranslation('health');
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(900);
  const [draft, setDraft] = useState<TimeRange | null>(null);
  const drag = useRef<{ x0: number; moved: boolean } | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(320, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const lanes: Lane[] = useMemo(() => {
    const l: Lane[] = [{ key: 'activity', h: 20 }];
    if (health.hasDebug) l.push({ key: 'errors', h: 16 }, { key: 'capture', h: 16 });
    l.push({ key: 'lostStar', h: 30 }, { key: 'setup', h: 16 });
    if (health.hasDebug) l.push({ key: 'app', h: 14 });
    return l;
  }, [health.hasDebug]);

  if (health.startMs == null || health.endMs == null) return null;
  const span = Math.max(health.endMs - health.startMs, 60_000);
  const t0 = health.startMs - span * 0.01;
  const t1 = health.endMs + span * 0.01;
  const L = LABEL_W;
  const R = width - 6;
  const X = (ms: number) => L + ((ms - t0) / (t1 - t0)) * (R - L);
  const T = (x: number) => t0 + ((Math.min(Math.max(x, L), R) - L) / (R - L)) * (t1 - t0);

  const Y: Record<string, [number, number]> = {};
  let y = 4;
  for (const lane of lanes) { Y[lane.key] = [y, lane.h]; y += lane.h + 4; }
  const plotBottom = y - 4;
  const H = y + 14;

  const step = TICK_STEPS.find((s) => (t1 - t0) / s <= Math.max(3, (R - L) / 90)) ?? TICK_STEPS.at(-1)!;
  const ticks: number[] = [];
  for (let m = Math.ceil(t0 / step) * step; m <= t1; m += step) ticks.push(m);

  const marks: ReactNode[] = [];
  const tip = (i: HealthIssue, ms?: number) =>
    `${issueName(t, i)} · ${ms != null ? fmtClockSec(ms) : issueWhen(i.times)}`;
  const pick = (id: string) => () => { if (!drag.current?.moved) onPick(id); };

  // Activity: guiding (quiet), calibration (darker), Guiding Assistant (thin accent bar on top).
  {
    const [yy, h] = Y.activity;
    for (const a of health.activity) {
      const x1 = X(a.startMs);
      const x2 = Math.max(X(a.endMs), x1 + 2);
      const label = a.kind === 'ga' ? t('activity.ga') : t(`activity.${a.kind}`, { section: (a.section ?? 0) + 1 });
      const title = `${label} · ${fmtClock(a.startMs)} – ${fmtClock(a.endMs)}`;
      if (a.kind === 'ga') {
        marks.push(<rect key={`ga${a.startMs}`} x={x1} y={yy} width={x2 - x1} height={3} fill="var(--nh-accent)" opacity={0.8}><title>{title}</title></rect>);
        continue;
      }
      marks.push(
        <rect key={`a${a.startMs}`} x={x1} y={yy + 3} width={x2 - x1} height={h - 6} rx={2}
          fill="var(--nh-quiet)" opacity={a.kind === 'cal' ? 0.95 : 0.55}><title>{title}</title></rect>,
      );
      if (x2 - x1 > 22 && a.section != null) {
        marks.push(
          <text key={`al${a.startMs}`} x={(x1 + x2) / 2} y={yy + h / 2 + 3.5} textAnchor="middle" fontSize={10}
            fontWeight={700} className="pointer-events-none" fill="var(--nh-track-text, #0f172a)">{a.section + 1}</text>,
        );
      }
    }
  }

  const laneIssues = (cat: HealthIssue['category'][]) => health.issues.filter((i) => cat.includes(i.category));

  if (Y.errors) {
    const [yy, h] = Y.errors;
    for (const i of laneIssues(['error'])) {
      for (const ms of i.times.slice(0, MAX_MARKS)) {
        marks.push(
          <text key={`e${i.id}${ms}`} x={X(ms)} y={yy + h / 2 + 5} textAnchor="middle" fontSize={13} fontWeight={800}
            fill={sevFill(i.severity)} className="cursor-pointer" onClick={pick(i.id)}><title>{tip(i, ms)}</title>✕</text>,
        );
      }
    }
  }

  if (Y.capture) {
    const [yy, h] = Y.capture;
    for (const i of laneIssues(['capture'])) {
      for (const ms of i.times.slice(0, MAX_MARKS)) {
        marks.push(
          <text key={`c${i.id}${ms}`} x={X(ms)} y={yy + h / 2 + 4.5} textAnchor="middle" fontSize={12}
            fill={sevFill(i.severity)} className="cursor-pointer" onClick={pick(i.id)}><title>{tip(i, ms)}</title>▣</text>,
        );
      }
    }
  }

  {
    const [yy, h] = Y.lostStar;
    const lost = laneIssues(['lostStar']);
    const maxN = Math.max(1, ...lost.flatMap((i) => (i.bins ?? []).map((b) => b.n)));
    const bw = Math.max(1.4, ((R - L) * 60_000) / (t1 - t0) - 0.4);
    // Looping first, so guiding bars sit on top.
    for (const i of [...lost].sort((a) => (a.kind === 'lostStarLooping' ? -1 : 1))) {
      const looping = i.kind === 'lostStarLooping';
      for (const b of i.bins ?? []) {
        const bh = Math.max(2, (b.n / maxN) * (h - 3));
        marks.push(
          <rect key={`l${i.id}${b.tMs}`} x={X(b.tMs)} y={yy + h - 1 - bh} width={bw} height={bh}
            fill={looping ? 'var(--nh-quiet)' : sevFill(i.severity)} opacity={looping ? 0.5 : 1}
            className="cursor-pointer" onClick={pick(i.id)}>
            <title>{`${issueName(t, i)} · ${fmtClock(b.tMs)} · ${b.n}`}</title>
          </rect>,
        );
      }
    }
  }

  {
    const [yy, h] = Y.setup;
    const cy = yy + h / 2;
    // Info rows (each calibration) first, so flagged marks draw over them.
    const setup = laneIssues(['setup']).sort((a, b) => (a.severity === 'info' ? -1 : 0) - (b.severity === 'info' ? -1 : 0));
    for (const i of setup) {
      const quiet = i.severity === 'info';
      for (const ms of i.times.slice(0, MAX_MARKS)) {
        const x = X(ms);
        const r = quiet ? 4 : 4.5;
        marks.push(
          <rect key={`s${i.id}${ms}`} x={x - r} y={cy - r} width={r * 2} height={r * 2}
            transform={`rotate(45 ${x} ${cy})`} fill={quiet ? 'none' : sevFill(i.severity)}
            stroke={quiet ? 'var(--nh-quiet)' : 'none'} strokeWidth={1.5}
            className="cursor-pointer" onClick={pick(i.id)}><title>{tip(i, ms)}</title></rect>,
        );
      }
    }
  }

  if (Y.app) {
    const [yy, h] = Y.app;
    for (const i of laneIssues(['app'])) {
      for (const ms of i.times.slice(0, MAX_MARKS)) {
        marks.push(
          <rect key={`p${i.id}${ms}`} x={X(ms) - 1} y={yy + 2} width={2.2} height={h - 4} fill={sevFill(i.severity)}
            className="cursor-pointer" onClick={pick(i.id)}><title>{tip(i, ms)}</title></rect>,
        );
      }
    }
  }

  const shown = draft ?? range;
  const localX = (e: React.PointerEvent) => e.clientX - (svgRef.current?.getBoundingClientRect().left ?? 0);

  return (
    <div ref={boxRef} className="relative w-full select-none" title={t('timelineHint')}>
      <svg
        ref={svgRef}
        width={width}
        height={H}
        className="block"
        data-testid="health-timeline"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          drag.current = { x0: localX(e), moved: false };
          (e.currentTarget as SVGSVGElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d) return;
          const x = localX(e);
          if (Math.abs(x - d.x0) < 4 && !d.moved) return;
          d.moved = true;
          const [a, b] = [T(d.x0), T(x)].sort((p, q) => p - q);
          setDraft([a, b]);
        }}
        onDoubleClick={() => { if (range) onRange(null); }}
        onPointerUp={() => {
          const d = drag.current;
          if (d?.moved && draft) onRange(draft);
          setDraft(null);
          // Keep `moved` readable for the click that follows this pointerup.
          setTimeout(() => { drag.current = null; }, 0);
        }}
      >
        {lanes.map((lane) => {
          const [yy, h] = Y[lane.key];
          return (
            <g key={lane.key}>
              <rect x={L} y={yy} width={R - L} height={h} rx={2} fill="var(--nh-track)" />
              <text x={L - 8} y={yy + h / 2 + 4} textAnchor="end" fontSize={11} fill="currentColor" className="text-slate-400">
                {t(`lanes.${lane.key}`)}
              </text>
            </g>
          );
        })}
        {ticks.map((m) => (
          <g key={m}>
            <line x1={X(m)} x2={X(m)} y1={4} y2={plotBottom} stroke="var(--nh-quiet)" strokeOpacity={0.3} />
            <text x={X(m)} y={H - 2} textAnchor="middle" fontSize={10} fill="currentColor" className="text-slate-500">{fmtClock(m)}</text>
          </g>
        ))}
        {marks}
        {shown && (
          <rect x={X(shown[0])} y={1} width={Math.max(2, X(shown[1]) - X(shown[0]))} height={plotBottom}
            fill="var(--nh-accent)" fillOpacity={0.1} stroke="var(--nh-accent)" strokeWidth={1.5}
            className="pointer-events-none" />
        )}
      </svg>
      {/* Clears the picked range; sits in the label column's empty bottom corner. */}
      {range && (
        <button
          type="button"
          onClick={() => onRange(null)}
          title={t('timelineResetTooltip')}
          data-testid="health-timeline-reset"
          className="nh-accent absolute bottom-0 start-0 rounded border border-current px-1.5 text-[10.5px] leading-4 hover:bg-slate-800"
        >
          ↺ {t('timelineReset')}
        </button>
      )}
    </div>
  );
}
