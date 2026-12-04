import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { AnalysisModal } from '../components/AnalysisModal';
import { DebugLogViewer } from '../components/DebugLogViewer';
import { SectionList } from '../components/SectionList';
import { StatsTabs } from '../components/StatsTabs';
import { GuideGraph } from '../components/GuideGraph';
import { ScatterView } from '../components/ScatterView';
import { CalibrationTabs } from '../components/CalibrationTabs';
import { SectionHeader } from '../components/SectionHeader';
import { SectionSummary } from '../components/SectionSummary';
import { GraphToolbar } from '../components/GraphToolbar';
import { GraphContextMenu } from '../components/ContextMenu';
import { RecentsDropdown } from '../components/RecentsDropdown';
import { RecentLogsModal } from '../components/RecentLogsModal';
import { LogsFolderPane } from '../components/LogsFolderPane';
import { SidebarResizer } from '../components/SidebarResizer';
import { AnnotationModal } from '../components/AnnotationModal';
import { LanguagePicker } from '../components/LanguagePicker';
import { ThemePicker } from '../components/ThemePicker';
import { RaDecColorPicker } from '../components/RaDecColorPicker';
import { GAResultsPanel } from '../components/GAResultsPanel';
import { GuidingDashboard } from '../components/GuidingDashboard';
import { CalibrationDashboard } from '../components/CalibrationDashboard';
import { useLogStore } from '../state/logStore';
import { useAnnotationStore } from '../state/annotationStore';
import { useViewStore } from '../state/viewStore';
import { useKeyboardShortcuts } from '../state/useKeyboard';
import { useCalAssistScan, useCalAssistResults } from '../state/calAssistStore';
import { useNightHealthScan, useNightHealthStore } from '../state/nightHealthStore';
import { NightHealthView } from '../components/health/NightHealthView';
import { NightHealthEntry } from '../components/health/NightHealthEntry';
import { themeOf } from '../themes';

export function ViewerPage() {
  useKeyboardShortcuts();
  // Find, per calibration, whether PHD2's Calibration Assistant was used —
  // from the cache or a debug log readable without a prompt.
  useCalAssistScan();
  const calAssist = useCalAssistResults();
  // Night health for the open log: guide log at once, debug log when readable.
  useNightHealthScan();
  const healthOpen = useNightHealthStore((s) => s.open);
  const { t } = useTranslation('common');
  const log = useLogStore((s) => s.log);
  const meta = useLogStore((s) => s.meta);
  const openEditor = useAnnotationStore((s) => s.openEditor);
  // Friendly name for the open log, when the user has set one — the header
  // shows it in place of the verbose PHD2 filename (which stays in the hover
  // title and the SectionSummary strip). Falls back to the filename.
  const annotation = useAnnotationStore((s) => s.current);
  const sectionIdx = useLogStore((s) => s.selectedSection);
  const graphMode = useViewStore((s) => s.graphMode);
  const theme = useViewStore((s) => s.theme);
  const sidebarCollapsed = useViewStore((s) => s.sidebarCollapsed);
  const setSidebarCollapsed = useViewStore((s) => s.setSidebarCollapsed);
  const sidebarWidthPx = useViewStore((s) => s.sidebarWidth);

  // Apply the active theme to <html> as a data attribute. CSS in
  // index.css selectors `[data-theme="paper"] .bg-slate-900 { ... }`
  // override the default Tailwind slate-* surface classes for non-default
  // themes. We use the html element (not body) so the rule cascade also
  // affects the body background painted before React hydrates — avoids
  // a flash of dark theme on first paint when a non-default theme is
  // restored from localStorage.
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = themeOf(theme).dataAttr;
    return () => { delete root.dataset.theme; };
  }, [theme]);

  // With no log open, the sidebar is the ONLY way in — it holds the drop zone
  // (LogsFolderPane) and Recents. `sidebarCollapsed` persists across reloads, so
  // a user who collapsed it while reading a log would come back to a 16px rail
  // and an empty page with no obvious way to open anything. Force it open
  // whenever we're logless. Runs on `log` transitions only, so collapsing the
  // sidebar *while a log is open* still sticks — we're not fighting the user,
  // just refusing to strand them on an empty screen.
  useEffect(() => {
    if (!log) setSidebarCollapsed(false);
  }, [log, setSidebarCollapsed]);

  // No more dedicated home/landing page: the app always renders the viewer
  // chrome (header + sidebar + main pane). Until a log is loaded the sidebar
  // shows the Open-log drop zone (LogsFolderPane) and the Recents dropdown,
  // so the user has the same entry points without an extra hop.
  const sec = log && sectionIdx >= 0 ? log.sections[sectionIdx] : null;
  const showHealth = !!log && healthOpen;
  const isGuiding = !showHealth && sec?.type === 'GUIDING';
  const isCalibration = !showHealth && sec?.type === 'CALIBRATION';
  const sectionHdr = sec && log
    ? sec.type === 'GUIDING'
      ? log.sessions[sec.idx]?.hdr
      : log.calibrations[sec.idx]?.hdr
    : null;

  // Grid template flips between expanded sidebar (260px) and a thin
  // 16px rail that holds only the expand chevron. Keeping the rail
  // visible (rather than fully hiding the sidebar) guarantees the
  // user can always see how to bring the sidebar back.
  const sidebarWidth = sidebarCollapsed ? '16px' : `${sidebarWidthPx}px`;

  return (
    <>
      <div
        className="grid h-full grid-rows-[auto_1fr]"
        style={{ gridTemplateColumns: `${sidebarWidth} 1fr` }}
      >
        <header className="col-span-2 flex items-center justify-between border-b border-slate-800 px-4 py-2">
        <h1 className="text-sm font-medium">
          {t('appName')}
          <span className="ms-2 text-xs text-slate-500" title={t('buildTooltip', { hash: __APP_GITHASH__ })}>
            v{__APP_VERSION__} · {__APP_GITHASH__}
          </span>
          {log && (
            <>
              <span className="mx-2 text-slate-700">|</span>
              {/* Friendly name when one is set, else the filename. Filenames
                  can be 30+ chars on real PHD2 logs; the smaller text-xs +
                  lighter slate-400 keeps it readable without forcing the
                  header to wrap on narrow viewports. The actual filename stays
                  in the hover title and the SectionSummary strip. */}
              <span className="break-all text-xs font-normal text-slate-400" title={meta?.name}>
                {annotation?.friendlyName ?? meta?.name}
              </span>
              {meta?.hash && (
                <button
                  className="ms-1 align-middle text-xs text-slate-500 hover:text-sky-400"
                  onClick={() => void openEditor(meta.hash, meta.name)}
                  title={t('annotations.annotateCurrentTooltip')}
                  aria-label={t('annotations.annotateCurrentTooltip')}
                >
                  ✎
                </button>
              )}
              <span className="ms-2 text-xs text-slate-500">{t('phdVersion', { version: log.phdVersion })}</span>
            </>
          )}
        </h1>
        <div className="flex items-center gap-3">
          <RaDecColorPicker />
          <ThemePicker />
          <LanguagePicker />
        </div>
      </header>
      {/* Sidebar spans the full content height so its scrollable section list
          extends to the bottom of the page, independent of the stats footer.
          Collapses to a 32px rail whose only content is the expand toggle —
          the rail stays visible so the user always knows where to click to
          bring the sidebar back. */}
      <aside className="relative flex overflow-hidden border-e border-slate-800">
        {sidebarCollapsed ? (
          // Collapsed: the entire 16px rail is the expand button. Subtle
          // monochrome slate (not a loud accent) so it recedes into the
          // chrome; the chevron points right toward where the sidebar
          // reappears, and brightens on hover to confirm it's clickable.
          <button
            type="button"
            onClick={() => setSidebarCollapsed(false)}
            title={t('sidebar.expandTooltip')}
            aria-label={t('sidebar.expand')}
            className="group flex h-full w-full items-center justify-center bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200"
          >
            <span className="text-sm font-semibold leading-none transition-transform group-hover:translate-x-0.5">›</span>
          </button>
        ) : (
          <>
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
              <div className="flex items-center border-b border-slate-800 bg-slate-900/40 px-2 py-1">
                <span className="text-[10px] uppercase tracking-widest text-slate-500">
                  {t('sidebar.title')}
                </span>
              </div>
              <LogsFolderPane />
              <RecentsDropdown />
              <NightHealthEntry />
              <div className="flex-1 overflow-y-auto">
                <SectionList />
              </div>
            </div>
            {/* Thin hide bar on the sidebar's right edge — the mirror image
                of the collapsed expand rail (16px, chevron-only, subtle
                slate). The chevron points left toward where the sidebar
                tucks away. */}
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              title={t('sidebar.collapseTooltip')}
              aria-label={t('sidebar.collapse')}
              className="group flex w-4 flex-shrink-0 items-center justify-center border-s border-slate-800 bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200"
            >
              <span className="text-sm font-semibold leading-none transition-transform group-hover:-translate-x-0.5">‹</span>
            </button>
            {/* Drag handle on the sidebar/main boundary — right of the hide
                bar. Resizes the expanded sidebar; double-click resets. */}
            <SidebarResizer />
          </>
        )}
      </aside>
      {/* Main column owns the toolbar, chart, and stats stack. The stats
          appear directly under the graph area (not under the sidebar). */}
      <main className="relative flex flex-col overflow-hidden">
        {showHealth && <NightHealthView />}
        {isGuiding && (
          <>
            <GraphToolbar />
            {/* Always-visible identification strip — filename + active
                section. Sits ABOVE the collapsible SectionHeader so the
                "what am I looking at" line is the first thing under the
                toolbar, whether or not the header is twirled open. */}
            {sec && log && (
              <SectionSummary
                filename={meta?.name}
                kind="GUIDING"
                date={log.sessions[sec.idx]?.date ?? ''}
                sectionIndex={sectionIdx}
                totalSections={log.sections.length}
              />
            )}
            {sectionHdr && <SectionHeader hdr={sectionHdr} kind="GUIDING" />}
            <GAResultsPanel />
            {/* Header dashboard hugs the diagram — see
                docs/superpowers/specs/2026-05-27-guiding-dashboard-design.md */}
            <GuidingDashboard />
            <GraphContextMenu>
              <div className="relative flex-1 overflow-hidden">
                {graphMode === 'TIME' ? <GuideGraph /> : <ScatterView />}
              </div>
            </GraphContextMenu>
            {/* Stats / Estimated Imaging Impact / Polar Alignment behind a tab
                strip — see
                docs/superpowers/specs/2026-06-19-tabbed-stats-footer-design.md */}
            <StatsTabs />
          </>
        )}
        {isCalibration && (
          <>
            {/* Filename + active-section strip above the collapsible header,
                mirroring the guiding layout. */}
            {sec && log && (
              <SectionSummary
                filename={meta?.name}
                kind="CALIBRATION"
                date={log.calibrations[sec.idx]?.date ?? ''}
                sectionIndex={sectionIdx}
                totalSections={log.sections.length}
                calAssist={calAssist[sec.idx] ?? null}
              />
            )}
            {sectionHdr && <SectionHeader hdr={sectionHdr} kind="CALIBRATION" />}
            {/* Pointing-context strip mirroring the guiding dashboard. */}
            <CalibrationDashboard />
            {/* Two-tab view: original Calibration plot+stats on tab 1,
                Backlash Analysis on tab 2 (loads a paired DEBUG log). */}
            <CalibrationTabs />
          </>
        )}
        {!log && (
          <div className="flex h-full items-center justify-center px-6 text-center text-sm text-slate-500">
            {t('noLogHint')}
          </div>
        )}
        {log && !sec && !showHealth && (
          <div className="flex h-full items-center justify-center text-slate-500">
            {t('selectSection')}
          </div>
        )}
      </main>
      </div>
      <AnalysisModal />
      <DebugLogViewer />
      <AnnotationModal />
      <RecentLogsModal />
    </>
  );
}
