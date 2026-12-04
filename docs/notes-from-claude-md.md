# Notes moved from CLAUDE.md (2026-11-16)

Feature narratives and status removed from CLAUDE.md to keep it small. CLAUDE.md keeps the rules and gotchas in short form.

### Polar alignment — status & open follow-ups

The polar-alignment **accuracy phase** (effective mean hour angle for the per-section Alt/Az split; whole-log least-squares "All Sections" solve with High/Medium/Low/— confidence; one toggling Section⟷All-Sections area (now the Polar Alignment tab — see *Guiding stats footer* below); narrow `wrapTip` tooltips) is complete and merged to `main` (PR #109, `945acf6`). Developer explainer: `docs/polar-alignment-explained.md`; spec + plan under `docs/superpowers/`. Prior phases: the per-section Polar Alignment Error feature; the desktop-default settling policy (#106).

Open follow-ups (non-blocking): (1) optional — add a residual-driven Low/Medium confidence test to `web/src/parser/__tests__/globalPolarAlignment.test.ts` (the final review's one recommendation); (2) the user wants a short-email summary of the PA approach for another developer — a draft was provided in chat, pending a decision on shortening it and/or adding it as an abstract to the explainer doc. More in `.claude/memory/pa-accuracy-status.md`.

### Guiding stats footer — tabbed (`StatsTabs`)

The guiding-section footer band (under the chart) is a **three-tab strip** — `web/src/components/StatsTabs.tsx`, mirroring `CalibrationTabs`: **Stats** (default) | **Estimated Imaging Impact** | **Polar Alignment**. Only the active panel renders; tab state is component-local and resets to Stats on each section switch.

- `StatsGrid` is now **stats-only** (Total / RA / Dec rows + included/excluded counts). The PA readout + bullseye + whole-log "All Sections" solve were extracted into `PolarAlignmentPanel`. `ImageImpact` is unchanged except its header.
- **The All-Sections PA confidence (High/Medium/Low) is computed but intentionally NOT shown in the UI** — the All-Sections line shows only the section count. The confidence still gates whether the solve resolves (insufficient → "—"), so don't treat its absence as a bug.
- The Imaging Impact and Polar Alignment tab headers carry an **"EXPERIMENTAL"** suffix by design ("Estimated Imaging Impact: EXPERIMENTAL", "Polar Alignment Error: EXPERIMENTAL").
- Shipped in PR #113 (squash `339570a`). Spec: `docs/superpowers/specs/2026-06-19-tabbed-stats-footer-design.md`. More in `.claude/memory/tabbed-stats-footer.md`.

### Analysis charts — gestures & view persistence

Chart pan/zoom is custom, not Plotly's built-in drag. The shared hook `web/src/components/useChartGestures.ts` (Plotly `dragmode:false`) maps **left-drag = pan X + zoom Y** (center-anchored), **right-drag = pan Y + zoom X**, shift/ctrl-drag = include/exclude range; scroll-zoom is Plotly's built-in.

- **Each chart persists its own view in a store** or hover/drag re-renders snap the range back to the data default: drift chart `driftXRangeView` + `driftYRangeView` (Y added #117) in `analysisStore`; periodogram `periodXRangeViewLog` + `yMaxViewPx`; GuideGraph `sectionViews`. The component feeds the stored view into `layout.{x,y}axis.range` each render.
- **Gotcha:** `yaxis.fixedrange:true` does NOT block programmatic `Plotly.relayout` of the range — it only disables user scroll/drag zoom on that axis. Charts keep it `true` to constrain *scroll* to X while the custom handler still drag-zooms Y. The drift-chart Y-zoom was broken (#117) only because Y wasn't persisted, not because of fixedrange.
- **Decision:** the drift chart X/Y view (like the periodogram) persists across the Raw RA / Residual / Manual Spike mode swaps **and** px↔arcsec scale flips — NOT auto-reset on scale flip (`setScaleMode` resets nothing). Resets only on modal (re)open. A drift-chart "Reset Y" affordance was deliberately left out (the "Reset Y" button is periodogram-only). More in `.claude/memory/analysis-chart-gestures.md`.

### CI / Pages deploy — Node 24 status

`.github/workflows/deploy-pages.yml` deploys on **every push to `main`** (`npm ci && npm run build` → `web/dist` → Pages; no path filter, so docs/memory merges deploy too). Live: https://bvalente22.github.io/phd2-log-viewer-web/.

- **Node 20 deprecation — ✅ fully resolved (2026-07-26).** Every action now runs on Node 24 and the workflow emits **no Node-version deprecation warnings**; the Sept 16 2026 Node-20 removal is a non-issue. #115 did `checkout@v4→v5`, `setup-node@v4→v5`, build `node-version 20→22`; #128 finished it with `upload-pages-artifact@v3→v5` and `deploy-pages@v4→v5` (GitHub shipped those Node 24 releases in Mar/Apr 2026, after #115 was written). Build Node stays at **22** — that's the toolchain, unrelated to the action-runner deprecation.
- **Watch out on future bumps:** `upload-pages-artifact@v4.0.0` stopped including **dotfiles** in the artifact. Harmless here (`web/dist` has none and needs no `.nojekyll`), confirmed by artifact-size parity 1,695,627 B → 1,696,917 B (+0.08%). v5 adds `include-hidden-files` if that changes.
- **Testing workflow changes:** `gh workflow run "Deploy to GitHub Pages" --ref <branch>` validates the **build** job, but the **deploy** job is rejected by the `github-pages` environment protection rule (only `main` may deploy), so a branch dispatch publishes nothing and can't validate `deploy-pages`. That step is only exercised by merging. A failed deploy doesn't take the site down — Pages keeps serving the last good deployment.
- **Auth gotcha:** pushing under `.github/workflows/` can need the **`workflow`** scope (`gh auth refresh -h github.com -s workflow`, interactive terminal only). But as of 2026-07-26 `gh auth status` shows no `workflow` scope and the push still succeeded — git uses the OS credential manager, a separate credential from the `gh` API token. Attempt the push; only refresh if it actually fails. More in `.claude/memory/ci-pages-deploy.md`.

### Log setup attributes + the mount worm-period catalog

Shipped 2026-07-26 (PRs #129–#132). The annotate dialog carries a **Setup attributes** block: mount type (`gem`/`strainwave`/`altaz`), mount worm period (seconds, 2dp, **0 = unknown**), a "high resolution encoders" checkbox, and Imaging System Image Scale.

- **Image scale is NOT on the annotation record.** It reads/writes the pre-existing per-log `imaging:` sidecar owned by the Estimated Imaging Impact panel, so both places are one number — **never add a second image-scale field.** The mount fields (`mountType`, `wormPeriodSec`, `hasEncoders`) are optional on disk so old records read as GEM / unknown / no-encoders; use `toMountType()` / `effectiveWormPeriod()` / `normalizeWormPeriod()` rather than re-deriving the "absent/0/negative = unknown" rule.
- **`hasEncoders` distinguishes explicit `false` from "not supplied"** so un-ticking persists (the other attributes use "undefined keeps existing"). "Clear" blanks name+notes only — hardware config survives it.
- **1× period precedence: explicit per-log edit > mount worm period > auto-detected peak.** A `WORM` badge marks a 1× taken from hardware config; editing the Primary period offers to promote that value to the mount's worm period.
- **The catalog is a data file, not source.** `mountData/telescope_mount_worm_periods.tsv` at the repo root is the only copy, imported via Vite `?raw` — refreshing it is replace-the-file-and-push, no code change. `vite.config.ts` needs `server.fs.allow: ['..']` (dev-server only; the build reads it directly). The parser skips malformed rows rather than throwing and detects the header by its unparseable period column, not its text. ⚠️ **Tests assert SHAPE ONLY against the real file** — pinning a model/period/count turns a routine data refresh into a failing build (the #126 trap).
- **`MountLookup` popup:** fixed-positioned (the dialog body is an `overflow-y-auto` scroll container that would clip it), anchored to the field via `data-attr-field` (not the 20px trigger), and **Escape is handled in the capture phase with `stopPropagation()`** or it also dismisses the parent dialog.
- **No React Testing Library in this repo** — component interactions are browser-verified via Playwright MCP, not unit-tested. Adding RTL is a dependency change needing user sign-off. More in `.claude/memory/log-attributes-and-mount-catalog.md`.

### Analysis periodogram — top-3 peak markers & the auto primary

Shipped 2026-10-19 (PRs #133, #134). The periodogram draws a **color-coded dotted vertical line at each top-3 period**; the numbered chips under the chart and the top-3 cards (left stripe + chip) share the color per rank.

- **One color source:** `PlotThemeColors.peakMarkers` in `themes.ts` (rose / violet / silver on dark themes, deepened on paper/monochrome), read via `peakColor()` / `<PeakChip>` (`components/PeakChip.tsx`). The hues were chosen to avoid the periodogram's amber/teal traces and the RA/Dec blue/red, and checked for protan/deutan separation. Chips use `paper` as ink, so `themes.test.ts` enforces ≥ 4.5:1 marker-vs-paper; keep that if you change a color.
- **Lines are Plotly layout shapes rebuilt from `topPeaks` each render**, so they follow every recompute (Primary edit/reset, worm period, Max Period, tab swap); no peaks → no lines. **Gotcha:** on a log axis, shape `x0/x1` are in **data units** (unlike `axis.range`, which is log10).
- Colliding chips are spread sideways by the pure `spreadMarkers()` (`components/peakMarkerLayout.ts`), order-preserving.
- **Decision — the auto primary ignores Max Period.** `autoPrimaryRaw` searches the fixed `DEFAULT_MAX_PERIOD_SEC` (720s) window, not `s.maxPeriodSec`; Max Period only filters the top-3 list. Using the live filter let one Max Period tweak permanently hijack the persisted primary: a shorter period has more cycles, and cycles decide "stronger". **Don't reintroduce `s.maxPeriodSec` there.** Auto records carry `fixedWindow: true`. Unmarked pre-fix records are compared by section length (cycles × value) so they heal when that section is reopened.
- **User rule — a manual primary ALWAYS overrides (PR #136).** When the 1× is set by hand (an edit in the Analysis field, or the mount worm period from log attributes), the 1× peak's card, dotted line and chip show that value, not the FFT measurement. The user was explicit that this was already implied by the original request, so don't regress it. `applyPrimaryOverride()` (`parser/perioPeaks.ts`) picks the strongest top-3 peak within ±15% (`PRIMARY_CAP_TOLERANCE`), swaps in the manual period, keeps the measured amplitude, and records `measuredPeriod` (shown in the card tooltip, plus an EDITED/WORM badge). Auto-detected primaries are untouched.
- **Theme CSS gotcha (also `bg-slate-800/NN`, fixed in #137):** every translucent `bg-slate-9xx/NN` variant needs an explicit override in **all four** non-default theme blocks of `index.css`, or it stays dark slate on every theme (that was the "dark strips on paper" bug). Sky accent text is deepened on paper/monochrome only.
- Open follow-ups (non-blocking): (1) the "No periodogram peaks under {{seconds}}s" message shows Max Period even when the real cap is the primary/worm period (worm 5s still says "under 720s"); (2) night theme leaves sky accent text undimmed. More in `.claude/memory/analysis-peak-markers.md`.

### Opening logs — zip bundles & multi-log drops

Shipped 2026-10-20 (PR #137). The open-log pad (`LogsFolderPane`; the only log drop zone) accepts `.zip` files, loose logs, or any mix. A typical input is PHD2's **Upload Log Files** bundle `PHD2_logs_XXXX.zip`: flat, Deflate, pairs named `PHD2_GuideLog_<ts>` / `PHD2_DebugLog_<ts>`. Samples are in `sample data/` (gitignored).

- **No zip dependency, by design:** `storage/zipReader.ts` uses the platform `DecompressionStream('deflate-raw')`. It reads only the central directory up front and inflates one entry on demand. Supports stored/deflate, data descriptors, ZIP64. Encrypted entries and other methods throw a coded `ZipError` (shown as a friendly reason). Adding a zip library would be a dependency change needing sign-off — don't.
- **Pairing lives in `storage/logBundle.ts`** (pure, store-free): `GuideLog`→`DebugLog` basename match, through zip folders, skipping `__MACOSX/` and `._` files. It keeps the old fallbacks (lone renamed pair; renamed lone guide log). `debugLogNameFor` moved here and is re-exported from `debugLogAccess`.
- **User decision — multi-log drops get a sidebar list** (`BundleLogList`). The newest log opens, and a "Logs in <zip>" list under the pad switches nights. It's hidden for single-log drops, replaced by the next drop, and has × to dismiss. Logs reach Recents only when opened. The user chose this over a chooser dialog and over dumping everything into Recents.
- **Debug logs stay lazy:** the session stash accepts a loader (`StashedDebugLog = File | () => Promise<File>`), so a zipped debug log is inflated on first use and then memoized. In Chromium, `debugLogHandles` records can carry `entry` (handle = the ZIP, entry = path inside), so a zipped debug log resolves after a Recents reopen in a later session. The debug log is keyed by the loaded text's own hash, so a failed parse can't attach it to the previous log.
- **Testing zips:** test files run `// @vitest-environment node` (real Blob.stream / (De)CompressionStream). `storage/__tests__/zipFixture.ts` writes real archives in memory (stored, deflate, ZIP64, encrypted, comment). There are no Node types in the TS config, so don't import `node:zlib` in tests.

### Calibration Assistant indicator

Shipped 2026-12-02 (PR #140). Calibration sections show **CA ✓** (tinted by the assistant's own rating: green good, amber acceptable, red poor/failed, sky unrated) or a grey **CA ✗**, read from the companion debug log. They appear in the section list, the summary strip and the calibration dashboard. With no readable debug log there is no badge.

- **User decisions:** match `CalAsst:` (what PHD2 actually writes) and `CA:` (the original ask). Use a **widened window**: from the previous calibrate/guide run start through 10 s after the calibration ends, capped at the next run. A strict start→end window misses every real case, because the slew line comes 30–110 s before the start and the rating ~1 s after the end.
- The background scan never prompts (`resolveDebugLogFile(name, { prompt: false })`) and is cached per log hash in the `calasst:` sidecar. Bump `CAL_ASSIST_SCAN_VERSION` when the rules change. More in `.claude/memory/calibration-assistant-indicator.md`.
