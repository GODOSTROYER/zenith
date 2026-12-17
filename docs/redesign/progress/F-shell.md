# F-shell — hand-off (save point)

**Done (pushed, verified in browser light/dark, 1440/390):** new chrome replaces rail + context bar.
`src/components/shell/`: `app-chrome.tsx` (rendered by `(product)/layout.tsx`), `top-bar.tsx`, `avatar-menu.tsx`,
`project-breadcrumb.tsx`, `environment-pill.tsx` (pill + switcher, 24), `environment-view.ts`, `project-frame.tsx`
(rendered by `p/[slug]/layout.tsx`), `project-toolbar.tsx` (CostPill, Add service), `hosting-selector.tsx`,
`view-tabs.tsx` (More menu), `settings-nav.tsx` (`SettingsLayout`), `ask-gimbal.tsx`, `theme-switch.tsx`,
`chrome-styles.ts`; `src/components/workspace/share-project.tsx`. Deleted product-chrome, project-chrome,
navigation, activity-bell, workbench.css. Export names per brief unchanged. All 10 data-tour hooks placed.
Menus, Esc focus return, env switch (`?env=`), ⌘K, theme switch driven with Playwright.

**In progress (this commit, unverified):** test rewrites by a stopped worker — `tests/redesign/shell/*`,
`tests/platform-ui/interactions.test.tsx` (ShellNavigation → SettingsNav), deleted `tests/shell/activity-bell.test.tsx`
and `context-summary.test.tsx`; `tests/shell/workbench.test.tsx` and `project-environment.test.tsx` may still import
deleted files. Worker last noted a bug to pin in `destinations.test.ts` (unknown — re-check `destinations.ts`).

**Next:** finish/fix those tests; run `npm run typecheck`, `npm run lint`, `npm test`; send the orchestrator the report.

**For S11:** `/platform/**` shows Settings nav plus old `PlatformNav`; legacy pages left-aligned, no max width.
