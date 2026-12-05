import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Category } from '../../parser/health';
import { useLogStore } from '../../state/logStore';
import { useViewStore } from '../../state/viewStore';
import { useNightHealth, useNightHealthStore } from '../../state/nightHealthStore';
import { fmtInteger, wrapTip } from '../../i18n/format';
import { CATEGORY_ICON, issueName } from './healthText';
import { sectionChips } from './NightHealthEntry';

const CATEGORIES: Category[] = ['error', 'capture', 'lostStar', 'setup', 'app', 'explained'];
const CATEGORY_LABEL: Record<Category, string> = {
  error: 'lanes.errors',
  capture: 'lanes.capture',
  lostStar: 'lanes.lostStar',
  setup: 'lanes.setup',
  app: 'lanes.app',
  explained: 'tiles.explained',
};

/**
 * Guide-graph toolbar control for the Night health overlay: the chip toggles
 * the overlay (and shows this section's problem / warning counts), ▾ picks the
 * categories it draws.
 */
export function IssuesToggle() {
  const { t } = useTranslation('health');
  const health = useNightHealth();
  const log = useLogStore((s) => s.log);
  const section = useLogStore((s) => s.selectedSection);
  const on = useViewStore((s) => s.issueOverlay);
  const setOn = useViewStore((s) => s.setIssueOverlay);
  const cats = useViewStore((s) => s.issueCats);
  const toggleCat = useViewStore((s) => s.toggleIssueCat);
  const graphMode = useViewStore((s) => s.graphMode);
  const [menu, setMenu] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenu(false); };
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setMenu(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [menu]);

  const loc = log && section >= 0 ? log.sections[section] : null;
  if (!health || !log || !loc || loc.type !== 'GUIDING') return null;
  const timed = log.sessions[loc.idx].startsMs != null;
  const disabled = graphMode === 'SCATTER' || !timed;
  const active = on && !disabled;
  const chips = sectionChips(health, section, (i) => issueName(t, i));
  const count = (c: Category) =>
    health.issues.reduce((n, i) => n + (i.category === c ? i.sectionCounts[section] ?? 0 : 0), 0);
  const tip = !timed ? t('overlay.needsTime') : t('overlay.tooltip');

  return (
    <div ref={rootRef} className="nh relative ms-3 flex items-center" data-testid="issues-toggle">
      <button
        type="button"
        onClick={() => setOn(!on)}
        disabled={disabled}
        aria-pressed={active}
        title={wrapTip(tip)}
        className={`flex items-center gap-1.5 rounded-s border px-2 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          active
            ? 'border-[color:var(--nh-accent)] bg-slate-700 text-slate-100'
            : 'border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700'
        }`}
      >
        <span className="font-semibold uppercase tracking-wider">{t('overlay.label')}</span>
        {chips.map((c) => (
          <span key={c.category} className={`tabular-nums nh-${c.severity}`} title={wrapTip(c.tip)}>
            {c.text}
          </span>
        ))}
      </button>
      <button
        type="button"
        onClick={() => setMenu((v) => !v)}
        disabled={disabled}
        aria-haspopup="true"
        aria-expanded={menu}
        title={t('overlay.menuTooltip')}
        className={`rounded-e border border-s-0 px-1.5 py-0.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
          active
            ? 'border-[color:var(--nh-accent)] bg-slate-700 text-slate-100'
            : 'border-slate-700 bg-slate-800 text-slate-400 hover:bg-slate-700'
        }`}
      >
        ▾
      </button>
      {menu && !disabled && (
        <div
          role="group"
          className="absolute start-0 top-full z-20 mt-1 w-max min-w-[13rem] rounded border border-slate-700 bg-slate-900 py-1 text-xs shadow-lg"
        >
          {CATEGORIES.map((c) => (
            <label key={c} className="flex cursor-pointer items-center gap-2 px-3 py-1 hover:bg-slate-800">
              <input
                type="checkbox"
                checked={cats[c]}
                onChange={() => {
                  // Ticking a category also turns the overlay on.
                  if (!cats[c] && !on) setOn(true);
                  toggleCat(c);
                }}
              />
              <span className={c === 'explained' ? 'text-slate-400' : 'text-slate-200'}>
                {CATEGORY_ICON[c]} {t(CATEGORY_LABEL[c])}
              </span>
              <span className="ms-auto ps-4 tabular-nums text-slate-500">{fmtInteger(count(c))}</span>
            </label>
          ))}
          <div className="my-1 border-t border-slate-700" />
          <button
            type="button"
            className="nh-accent w-full px-3 py-1 text-start hover:bg-slate-800"
            onClick={() => {
              setMenu(false);
              // From the Issues menu, land on the issues themselves.
              useNightHealthStore.getState().setOpen(true);
              useNightHealthStore.getState().setTab('issues');
            }}
          >
            {t('title')} ›
          </button>
        </div>
      )}
    </div>
  );
}
