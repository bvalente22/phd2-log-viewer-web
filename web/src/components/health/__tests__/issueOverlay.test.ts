import { describe, expect, it } from 'vitest';
import type { HealthIssue, NightHealth } from '../../../parser/health';
import type { GuideSession } from '../../../parser';
import { toWallClockMs } from '../../../parser/debugTimestamps';
import { DEFAULT_ISSUE_CATS } from '../../../state/viewStore';
import {
  buildIssueOverlay, graphDomains, nearestMark, runsOf, sectionTimes, withAlpha, RAIL_HEIGHT,
} from '../issueOverlay';

const STARTS = new Date(2026, 11, 1, 21, 0, 0).getTime(); // local epoch, as parseLog gives
const BASE = toWallClockMs(STARTS);
const session = { startsMs: STARTS, duration: 1800 } as unknown as GuideSession;
const COLORS = { problem: '#ff0000', warning: '#ffaa00', info: '#888888', track: '#222222' };

function issue(p: Partial<HealthIssue>): HealthIssue {
  return {
    id: 'x', kind: 'pulseGuideFailed', category: 'error', severity: 'problem',
    label: null, device: null, count: 0, value: null, total: null,
    times: [], bins: null, firstMs: null, lastMs: null,
    sections: [], sectionCounts: {}, alert: null, breakdown: null, occurrences: [], doc: '',
    ...p,
  };
}
const occ = (tMs: number, section: number) => ({ tMs, section, lines: [], note: null, value: null });

function health(issues: HealthIssue[]): NightHealth {
  return {
    hasDebug: true, startMs: BASE, endMs: BASE + 3_600_000, activity: [], issues,
    problems: 0, warnings: 0,
    summary: { errors: null, lostStar: null, backlash: null, calibration: null, capture: null, app: null, explained: null },
  };
}

const build = (issues: HealthIssue[], cats = DEFAULT_ISSUE_CATS) => buildIssueOverlay({
  health: health(issues), section: 3, session, cats, colors: COLORS,
  name: (i) => i.kind, hint: 'open', guideTop: 0.9,
})!;

describe('graphDomains', () => {
  it('leaves room for the rail at the top only when it shows', () => {
    expect(graphDomains(false, false).guide).toEqual([0, 1]);
    const d = graphDomains(true, true);
    expect(d.rail).toEqual([1 - RAIL_HEIGHT, 1]);
    expect(d.star[1]).toBeLessThan(d.rail[0]);
    expect(graphDomains(false, true).guide[1]).toBeLessThan(d.rail[0]);
  });
});

describe('sectionTimes', () => {
  it('uses the section-tagged occurrences when the list is complete', () => {
    const i = issue({ count: 3, sectionCounts: { 3: 2, 5: 1 }, occurrences: [occ(BASE + 9000, 3), occ(BASE + 1000, 3), occ(BASE + 5000, 5)] });
    expect(sectionTimes(i, 3, [BASE, BASE + 1_800_000])).toEqual([BASE + 1000, BASE + 9000]);
    expect(sectionTimes(i, 4, [BASE, BASE + 1_800_000])).toEqual([]);
  });
  it('falls back to the times inside the span when occurrences are capped', () => {
    const i = issue({
      count: 100, sectionCounts: { 3: 99 }, occurrences: [occ(BASE, 3)],
      times: [BASE - 60_000, BASE + 10, BASE + 1_800_000, BASE + 1_900_000],
    });
    expect(sectionTimes(i, 3, [BASE, BASE + 1_800_000])).toEqual([BASE + 10, BASE + 1_800_000]);
  });
});

describe('buildIssueOverlay', () => {
  it('needs a clock-time session', () => {
    expect(buildIssueOverlay({
      health: health([]), section: 3, session: { startsMs: null, duration: 1 } as unknown as GuideSession,
      cats: DEFAULT_ISSUE_CATS, colors: COLORS, name: () => '', hint: '', guideTop: 1,
    })).toBeNull();
  });

  it('puts error marks on the rail at the chart X, with a dashed line through the trace', () => {
    const ov = build([issue({ id: 'pg', count: 2, sectionCounts: { 3: 2 }, occurrences: [occ(BASE + 60_000, 3), occ(BASE + 60_400, 3)] })]);
    expect(ov.marks.map((m) => m.x)).toEqual([STARTS + 60_000, STARTS + 60_400]);
    expect(ov.marks.every((m) => m.issueId === 'pg')).toBe(true);
    const glyphs = ov.traces.find((t) => (t as { name?: string }).name === 'issues') as { x: number[]; yaxis: string; text: string[] };
    expect(glyphs.yaxis).toBe('y3');
    expect(glyphs.text).toEqual(['✕', '✕']);
    // Two marks in the same second share one line; plus the rail's track.
    const lines = ov.shapes.filter((s) => s.type === 'line');
    expect(lines).toHaveLength(1);
    expect(lines[0].y1).toBe(0.9);
    expect(lines[0].line?.dash).toBe('dash');
  });

  it('shades runs of lost-star frames and ticks each frame', () => {
    const times = [BASE + 1000, BASE + 2000, BASE + 3000, BASE + 600_000];
    const ov = build([issue({
      id: 'lost', kind: 'lostStarGuiding', category: 'lostStar', severity: 'warning',
      count: 4, sectionCounts: { 3: 4 }, occurrences: times.map((t) => occ(t, 3)),
    })]);
    const ticks = ov.traces.find((t) => (t as { name?: string }).name === 'issues-lost') as { x: number[] };
    expect(ticks.x).toHaveLength(4);
    const runs = ov.shapes.filter((s) => s.type === 'rect' && s.xref === 'x');
    expect(runs).toHaveLength(2);
    expect(runs[0].fillcolor).toBe('rgba(255, 170, 0, 0.06)');
  });

  it('skips unticked categories and draws no lines for info rows', () => {
    const explained = issue({ id: 'e', kind: 'explained', category: 'explained', severity: 'info', count: 1, sectionCounts: { 3: 1 }, occurrences: [occ(BASE + 5000, 3)] });
    expect(build([explained]).marks).toHaveLength(0);
    const ov = build([explained], { ...DEFAULT_ISSUE_CATS, explained: true });
    expect(ov.marks).toHaveLength(1);
    expect(ov.shapes.filter((s) => s.type === 'line')).toHaveLength(0);
  });
});

describe('helpers', () => {
  it('runsOf groups close times', () => {
    expect(runsOf([1, 2, 10, 11, 30], 5)).toEqual([[1, 2], [10, 11], [30, 30]]);
  });
  it('nearestMark finds the closest mark within tolerance', () => {
    const marks = [{ x: 10, issueId: 'a' }, { x: 20, issueId: 'b' }, { x: 40, issueId: 'c' }];
    expect(nearestMark(marks, 18, 5)?.issueId).toBe('b');
    expect(nearestMark(marks, 31, 5)).toBeNull();
    expect(nearestMark(marks, 100, 80)?.issueId).toBe('c');
    expect(nearestMark([], 1, 1)).toBeNull();
  });
  it('withAlpha converts hex and passes other colours through', () => {
    expect(withAlpha('#0a0B0c', 0.5)).toBe('rgba(10, 11, 12, 0.5)');
    expect(withAlpha('red', 0.5)).toBe('red');
  });
});
