import type { Data, Shape } from 'plotly.js';
import type { HealthIssue, NightHealth, Severity } from '../../parser/health';
import type { GuideSession } from '../../parser';
import { toWallClockMs } from '../../parser/debugTimestamps';
import type { IssueCategories } from '../../state/viewStore';
import { CATEGORY_ICON, fmtClockSec } from './healthText';

/**
 * Night health on the guide graph: a thin "issue rail" across the top of the
 * chart (one mark per occurrence, coloured by severity), dashed lines through
 * the trace for errors and setup / app issues, and faint shading over runs of
 * lost-star frames. Pure: GuideGraph merges the result into its Plotly data.
 */

/** Paper fraction of the chart the rail takes, at the very top. */
export const RAIL_HEIGHT = 0.045;
const RAIL_GAP = 0.012;
/** Lost-star frames closer than this shade as one run. */
const LOST_RUN_GAP_MS = 60_000;
/** Tolerance when matching occurrence times to the section's own span. */
const SPAN_SLACK_MS = 1_000;

export interface GraphDomains {
  guide: [number, number];
  star: [number, number];
  rail: [number, number];
}

/** Y domains of the guide band, guide-star band and issue rail. */
export function graphDomains(showStar: boolean, showRail: boolean): GraphDomains {
  const top = showRail ? 1 - RAIL_HEIGHT - RAIL_GAP : 1;
  return {
    guide: showStar ? [0, 0.65] : [0, top],
    star: [0.7, top],
    rail: [1 - RAIL_HEIGHT, 1],
  };
}

export interface OverlayColors {
  problem: string;
  warning: string;
  info: string;
  track: string;
}

/** A clickable rail mark: chart X and the issue it belongs to. */
export interface IssueMark {
  x: number;
  issueId: string;
}

export interface IssueOverlay {
  traces: Data[];
  shapes: Partial<Shape>[];
  /** Sorted by x. */
  marks: IssueMark[];
}

export interface OverlayInput {
  health: NightHealth;
  /** Index into `GuideLog.sections` of the guiding section on the graph. */
  section: number;
  session: GuideSession;
  cats: IssueCategories;
  colors: OverlayColors;
  name: (i: HealthIssue) => string;
  /** Hover line under each mark, e.g. "Night health ›". */
  hint: string;
  /** Top of the guide band, in paper units (lines and shading stop there). */
  guideTop: number;
}

/** `#rrggbb` → `rgba(r,g,b,a)`; other colour strings pass through unchanged. */
export function withAlpha(color: string, a: number): string {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!m) return color;
  return `rgba(${parseInt(m[1], 16)}, ${parseInt(m[2], 16)}, ${parseInt(m[3], 16)}, ${a})`;
}

/**
 * Wall-clock times of an issue's occurrences inside this section. Uses the
 * section-tagged occurrences when the list is complete, otherwise (it is capped)
 * every time that falls inside the section's own span.
 */
export function sectionTimes(issue: HealthIssue, section: number, span: [number, number]): number[] {
  if ((issue.sectionCounts[section] ?? 0) === 0) return [];
  if (issue.occurrences.length >= issue.count) {
    return issue.occurrences
      .filter((o) => o.section === section && o.tMs != null)
      .map((o) => o.tMs as number)
      .sort((a, b) => a - b);
  }
  return issue.times.filter((t) => t >= span[0] - SPAN_SLACK_MS && t <= span[1] + SPAN_SLACK_MS);
}

/** Group sorted times into runs whose neighbours are at most `gap` apart. */
export function runsOf(times: number[], gap: number): [number, number][] {
  const runs: [number, number][] = [];
  for (const t of times) {
    const last = runs[runs.length - 1];
    if (last && t - last[1] <= gap) last[1] = t;
    else runs.push([t, t]);
  }
  return runs;
}

export function buildIssueOverlay(inp: OverlayInput): IssueOverlay | null {
  const { health, section, session, cats, colors, name, hint, guideTop } = inp;
  if (session.startsMs == null || !Number.isFinite(session.startsMs)) return null;
  const startsMs = session.startsMs;
  // Health times are wall-clock ms; the chart's X is the session's epoch start
  // plus elapsed time. Offsetting from the section's own start keeps the two in
  // step without a second time-zone conversion.
  const base = toWallClockMs(startsMs);
  const span: [number, number] = [base, base + session.duration * 1000];
  const toX = (t: number) => startsMs + (t - base);
  const colorOf = (s: Severity) => (s === 'problem' ? colors.problem : s === 'warning' ? colors.warning : colors.info);

  const glyph = { x: [] as number[], text: [] as string[], color: [] as string[], hover: [] as string[] };
  const tick = { x: [] as number[], color: [] as string[], hover: [] as string[] };
  const shapes: Partial<Shape>[] = [
    // The rail's track, so an empty rail still reads as "nothing here".
    {
      type: 'rect', xref: 'paper', yref: 'paper', layer: 'below',
      x0: 0, x1: 1, y0: 1 - RAIL_HEIGHT, y1: 1,
      fillcolor: colors.track, line: { width: 0 },
    },
  ];
  const marks: IssueMark[] = [];
  const lineAt = new Set<string>();

  for (const issue of health.issues) {
    if (!cats[issue.category]) continue;
    const times = sectionTimes(issue, section, span);
    if (times.length === 0) continue;
    const color = colorOf(issue.severity);
    const label = `${CATEGORY_ICON[issue.category]} ${name(issue)}`;
    const lost = issue.category === 'lostStar';
    for (const t of times) {
      const x = toX(t);
      const hover = `<b>${label}</b> · ${fmtClockSec(t)}<br><span style="opacity:0.75">${hint}</span>`;
      marks.push({ x, issueId: issue.id });
      if (lost) {
        tick.x.push(x); tick.color.push(color); tick.hover.push(hover);
        continue;
      }
      glyph.x.push(x); glyph.text.push(CATEGORY_ICON[issue.category]); glyph.color.push(color); glyph.hover.push(hover);
      if (issue.severity === 'info') continue;
      const key = `${Math.round(x / 1000)}:${color}`; // one line per second and colour
      if (lineAt.has(key)) continue;
      lineAt.add(key);
      shapes.push({
        type: 'line', xref: 'x', yref: 'paper',
        x0: x, x1: x, y0: 0, y1: guideTop,
        line: { color: withAlpha(color, 0.8), width: 1.2, dash: 'dash' },
      });
    }
    if (lost && issue.severity !== 'info') {
      for (const [a, b] of runsOf(times, LOST_RUN_GAP_MS)) {
        shapes.push({
          type: 'rect', xref: 'x', yref: 'paper', layer: 'below',
          x0: toX(a) - 1000, x1: toX(b) + 1000, y0: 0, y1: guideTop,
          fillcolor: withAlpha(color, 0.06), line: { width: 0 },
        });
      }
    }
  }

  const common = {
    type: 'scatter',
    yaxis: 'y3',
    showlegend: false,
    hovertemplate: '%{hovertext}<extra></extra>',
    cliponaxis: false,
  };
  const traces: Data[] = [];
  if (tick.x.length > 0) {
    traces.push({
      ...common,
      name: 'issues-lost',
      mode: 'markers',
      x: tick.x, y: tick.x.map(() => 0.5), hovertext: tick.hover,
      marker: { symbol: 'line-ns-open', size: 12, color: tick.color, line: { color: tick.color, width: 1.5 } },
    } as Data);
  }
  if (glyph.x.length > 0) {
    traces.push({
      ...common,
      name: 'issues',
      mode: 'text',
      x: glyph.x, y: glyph.x.map(() => 0.5), text: glyph.text, hovertext: glyph.hover,
      textfont: { size: 13, color: glyph.color },
    } as Data);
  }
  marks.sort((a, b) => a.x - b.x);
  return { traces, shapes, marks };
}

/** The mark nearest `x`, if it is within `tolerance` (chart units). */
export function nearestMark(marks: IssueMark[], x: number, tolerance: number): IssueMark | null {
  let lo = 0, hi = marks.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (marks[mid].x < x) lo = mid + 1;
    else hi = mid;
  }
  let best: IssueMark | null = null;
  for (const m of [marks[lo - 1], marks[lo]]) {
    if (m && Math.abs(m.x - x) <= tolerance && (!best || Math.abs(m.x - x) < Math.abs(best.x - x))) best = m;
  }
  return best;
}
