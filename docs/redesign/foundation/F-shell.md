# F-shell — the application chrome

## How this session works (differs from the scratch brief this was adapted from)

You are the lead of a **foundation session** running on your own cloud machine. Read
`docs/redesign/PLAN.md` fully, then this file. The slice sessions build on what you ship, so names and
signatures in PLAN and in this brief are binding.

- Branch: work on the branch your session was given; commit in small steps, staged by path, and push. Do not
  open a pull request.
- Set up once: `npm ci`; `ZENITH_DEMO_MODE=1 ZENITH_STORE=file ZENITH_FAST=1 npm run seed`; then start ONE dev
  server: `ZENITH_DEMO_MODE=1 ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite npm run dev`
  (port 3400, workspace "Kepler Labs", project `atlas`). Seed before starting the server. The dev server writes
  an `AGENTS.md` at the repo root — it is git-ignored; never commit it.
- **Machine budget (hard rule — an earlier session ran out of resources):** at most **three** workers at a time
  (Agent tool, `model: "opus"`), one dev server, one Chromium at a time (run Playwright checks one after another,
  never in parallel, close the browser when done), no parallel test runs. Workers use
  `node scripts/redesign/typecheck-paths.mjs <paths>`, `npx eslint <paths>`, `npx vitest run <paths>`; only you
  run the full `npm run typecheck` (about three minutes) and `npm test`, and never while workers are running
  heavy commands. You may also do the work yourself without workers — the split below is a suggestion.
- Screenshots: Playwright with Chromium is preinstalled (`const { chromium } = require('playwright')` in a `.cjs`
  script; do not install it). Keep scripts and images outside the repo. `deviceScaleFactor: 1`. Theme via
  `localStorage.setItem('zenith-theme', 'light' | 'dark')` in an init script.
- Stay in the paths this brief gives you. The backend is frozen (PLAN D3).
- Done means: every item below built and compared against the reference in light and dark at 1440×900 and
  390×844; `npm run typecheck`, `npm run lint` and `npm test` pass (or each remaining failure is shown to fail on
  the base commit too, or is listed with its cause for the legacy slice); branch pushed; then send ONE message to
  the orchestrator session with `send_message` (session id in your prompt): branch, head commit, every export
  with its exact signature, the `data-tour` hooks placed, what you could not keep or finish, and every existing
  screen that looks broken under your changes.

## Starting point

A first pass at this work is already in the tree, unfinished and unreviewed: `src/components/shell/{destinations.ts,
shell-routes.ts,slots.tsx,use-project-href.ts,workspace-switcher.tsx,workspace-tabs.tsx,brand-link.tsx,
theme-switch.tsx}` and edits to `chrome-slot.tsx`, `command-palette.tsx`. The layouts still render the old rail.
Read it critically against this brief: keep what is right, fix or replace what is not. The exported names
`TopBarActions`, `ToolbarRight` (`slots.tsx`), `useProjectHref` (`use-project-href.ts`), `AskGimbal`
(`ask-gimbal.tsx`), `SettingsLayout` (`settings-nav.tsx`), `resolveShell` (`shell-routes.ts`) and the tables in
`destinations.ts` are what other sessions import — keep those names and the signatures given below.

The F-canvas session runs at the same time on its own branch and owns `src/components/{map,canvas,panels}/**` and
`src/app/(product)/p/[slug]/page.tsx`. Until both branches are merged, the canvas page under your chrome is still
the old system map with its own toolbar — expected, not yours to fix.

## You own (exclusive)

`src/components/shell/**`, `src/app/(product)/layout.tsx`, `src/app/(product)/p/[slug]/layout.tsx`,
`src/components/workspace/share-project.tsx` (create a minimal working version; slice S2 takes it over),
`tests/redesign/shell/**`, and the existing tests that directly test files you rewrite
(`tests/ui/workbench-controls.test.tsx` and any test importing `@/components/shell/*` — find them with grep;
rewrite them for the new structure, keep each test's intent).

## References

- Every desktop-light / desktop-dark / phone-light / phone-dark frame shows the chrome. Study at least:
  workspace bar with tabs 01, 02, 06; workspace bar without tabs (sub-pages) 30, 42, 43, 44; focused bars 03, 04,
  33, 34 (✕ close), 35a, 46, 47, 48, 49; project bar + toolbar 05, 07, 08, 09, 10, 11, 14 (Gimbal mark button),
  24 (environment switcher open, non-production: orange dot, toolbar right side = "Est. $24/mo · Compare ·
  Preview"), 25 ("Est. additional $24/mo"), 26, 37 (pill without chevron while a panel is open), 60 ("Exit
  simulation", "Live $65/mo · Review"). Phone frames: 01 (icon buttons), 05, 06 (tabs on a second row), 07.
  `reference/sheets/dashboard-components.webp` (hosting selector variants, "Stage target change"),
  `reference/sheets/project-sharing-header-and-invitations.webp`.
- Maps: `docs/redesign/map/workspace.md` → "Workspace top bar"; `docs/redesign/map/project-views.md` → "Shared
  chrome" (ProjectTopBar, ProjectToolbar) and screen 24; `docs/redesign/map/guided-sim-legacy.md` → Part 2 (where
  every existing destination goes) and the list of tests asserting on the shell.
- Today's chrome, which you replace but whose behaviour you must keep: `product-chrome.tsx` (workspace switcher +
  create-workspace dialog, user menu, sign-out, activity bell, command palette, mobile drawer, demo banner
  handling), `project-chrome.tsx` (project + environment selection, cost, pending count, management-mode badge),
  `navigation.tsx`, `project-context.tsx` (do not change its data contract), `shell-context.tsx` (same),
  `chrome-slot.tsx`, `command-palette.tsx`, `screen-loading.tsx`, `error-boundary.tsx`, `workbench.css`.

## What to build

1. **`destinations.ts`** — the single table of navigation (PLAN §3, §3a): `WORKSPACE_TABS` (Projects `/overview`,
   Usage `/usage`, Settings `/workspace`), `SETTINGS_NAV` (groups: Team & access `/workspace/team`, Production
   approvals `/workspace/approvals`, Audit log `/workspace/audit`, Cloud accounts `/workspace/cloud-accounts`,
   Integrations (`/integrations`, `/platform/plugins`, `/platform/source`), Platform (`/platform`,
   `/platform/environments`, `/platform/readiness`, `/platform/runbooks`, `/platform/runners`,
   `/platform/standing-grants`, `/platform/placement`, `/platform/settings`, `/platform/releases`,
   `/platform/connections`), Gimbal (`/platform/coding-agent`)), `AVATAR_MENU` (Account `/account`, Your
   invitations `/invite`, Hosted apps `/apps`, Take the tour `/guide`, theme, sign out), `PROJECT_VIEWS` (Canvas
   `""`, Overview, Deploys, Logs, Metrics), `PROJECT_MORE` (Manifest `source`, Security, Activity, Project settings
   `settings`, and — until their replacements land — Repository, Revisions, Navigator, Observe are NOT listed:
   they stay reachable by URL and the palette). Each entry: `{ id, label, href | seg, icon, match }`. Export an
   `isActive(pathname, entry)` that matches whole segments. The command palette reads this table (update
   `command-palette.tsx` to build its navigation entries from it; keep its other features).
2. **`shell-routes.ts`** — `resolveShell(pathname): ShellMode` exactly as typed in PLAN §4.3, covering every route
   in PLAN §3 and §3a (workspace tabs on `/overview`, `/usage`, `/workspace`; workspace sub-pages without tabs and
   with a back link; Settings sub-pages (`/workspace/*`, `/integrations`, `/platform/**`) → workspace level with
   the Settings sub-navigation; `/account`, `/apps/**` → workspace level, no tabs; project routes with toolbar;
   project focused flows (`/p/[slug]/setup/**`, `/cloud-accounts`, `/plan/**`, `/draft/**`) → no toolbar, with the
   right back/close target as drawn; `/projects/new`, `/invite`, `/agent/link`, `/account/mfa/**`, `/apps/accept`
   → focused). Pure, table-driven, unit-tested for every route family.
3. **Top bar** — `top-bar.tsx` (+ small files beside it): mark + wordmark (existing `wordmark.tsx`/brand
   geometry; home link), then by mode: workspace name (click → workspace switcher with the existing select /
   create-workspace behaviour) or the project breadcrumb `← Projects / <Project>` (project name click → project
   switcher popover when there is more than one project) + `EnvironmentPill`; centre `WorkspaceTabs` (underline
   style; on phones as drawn); right: page actions slot, `AskGimbal`, Share (project level), theme toggle
   (icon-only), `AvatarMenu`. 64px high, bottom hairline, `bg1`. Focused mode: mark + context name, right side
   theme + (avatar or ✕ close as drawn).
4. **`avatar-menu.tsx`** — avatar (initials via the kit `Avatar`; no image field exists) opening a menu: signed-in
   identity, workspace switcher (if not already reachable from the name), `AVATAR_MENU` entries, theme choice
   (Light / Dark / AMOLED / System — the existing theme store and `ThemeToggle` logic), recent activity (the
   existing `ActivityBell` content moves here as a menu section or a "Activity" item opening it — do not drop the
   feature; show an unread dot on the avatar when the bell would have shown one), sign out. In demo mode (no
   user) show the demo identity as today.
5. **Project bar pieces** — `environment-pill.tsx` + `environment-switcher.tsx` (screen 24): pill shows a dot
   (green for production, orange for non-production), the environment name, a lock when production requires
   approval (`policies.approvalRequired`), chevron; the popover lists the real environments from
   `useProjectData()` with a state word (Live / Running / Not deployed / "24h left" only if a real expiry
   exists — it does not, so omit), provider · service count, and the real estimated cost with `est.`; selecting
   one calls `setSelectedEnv`; footer "＋ Create environment" → `?panel=environment-create`. `share-project`
   button rendering `ShareProject` from `@/components/workspace/share-project` (your minimal version: a popover
   with the project link + "Manage access" → `/workspace/team`).
6. **Project toolbar** — `project-toolbar.tsx`, `hosting-selector.tsx` (the selected environment's real provider
   and region with `ProviderMark`; read-only popover explaining where hosting is changed →
   `/p/[slug]/cloud-accounts`; sandbox says "Simulated"), `view-tabs.tsx` (a `<nav>` of links in the segmented
   style, tinted selected tab as drawn, preserving `?env=`; trailing `⋯` More menu from `PROJECT_MORE`; when the
   current route is a More destination no tab is selected and the More button shows as active), cost pill
   ("Est. $65/mo" from the changeset's projected figure, with the existing provenance tooltip / Simulated chip
   logic from `project-chrome.tsx`) + **Add service** → `?panel=add-service` on the canvas route. Non-production
   and panel-specific right sides come through the slot.
7. **Slots and helpers** — `slots.tsx`: `TopBarActions` and `ToolbarRight` (portal components built on the
   existing chrome-slot pattern; `ToolbarRight` replaces the default cost + Add service while mounted);
   `use-project-href.ts`: `useProjectHref(): (view?: string, params?: Record<string, string | undefined>) =>
   string` building `/p/<slug>[/<view>]?env=…&…` with the current environment preserved. Keep `useChromeSlot`
   exported and working for existing callers (grep for them).
8. **`settings-nav.tsx`** — `SettingsLayout({ children })`: the Settings sub-navigation (left column on desktop,
   horizontal scroller on phones) from `SETTINGS_NAV`, rendered by the product layout automatically for routes
   `resolveShell` marks as Settings sub-pages EXCEPT the drawn document pages 30/43/44 (`/workspace/team`,
   `/workspace/approvals`, `/workspace/audit`), which are drawn full-width with a "← Settings" back link.
9. **`ask-gimbal.tsx`** — `AskGimbal({ variant: "button" | "icon" | "link", ask?, context? })`: on a project route
   it links to `?panel=gimbal` (with `ask`/`context` when given); at workspace level it opens a small popover
   listing the workspace's projects ("Ask about Atlas" → `/p/atlas?panel=gimbal`). Uses `GimbalMark`. Export it —
   every slice uses it in panel footers.
10. **Layouts** — rewrite `(product)/layout.tsx` and `p/[slug]/layout.tsx` to render the new chrome from
    `resolveShell`, keeping: `requireProductPageAccess()`, `ToastProvider`, `ShellProvider`, the skip link,
    `ErrorBoundary`, the project provider/fallback behaviour, the main landmark, each route owning its scroll
    region, and the demo-mode banner. Remove the rail. Delete `workbench.css` rules that no longer apply (keep
    the file if anything still uses it).
11. **Tour hooks** — put these `data-tour` attributes on your elements: `workspace-tabs`, `ask-gimbal`,
    `avatar-menu`, `project-breadcrumb`, `env-pill`, `share`, `hosting`, `view-tabs`, `cost`, `add-service`.
12. Responsive: reproduce the phone frames (01, 05, 06, 07). Controls ≥44px on coarse pointers. Keyboard: tab
    order left → right, menus close on Esc and return focus, `aria-current="page"` on the active tab.

Things the old chrome showed that the design does not: the **pending-change count** (the canvas worker shows it
as the "Proposed change" chip — you only keep it in the cost pill's tooltip), the **management-mode badge**
(drop from the chrome; slice S8 surfaces it on Deploys), the **project list in the rail** (project switcher
popover on the project name), **Guide** and **New project** rail links (avatar menu / Projects page).

## Verify

Typecheck, eslint, your tests. On the dev server, in light and dark at 1440×900 and 390×844, screenshot
and compare against the reference chrome: `/overview`, `/usage`, `/workspace`, `/workspace/team`,
`/projects/new`, `/p/atlas`, `/p/atlas/overview`, `/p/atlas/deploys`, `/p/atlas/setup`, `/p/atlas/plan`,
`/p/atlas/security`, `/platform`, `/account`. Page bodies are still the old screens or placeholders — only the
chrome is yours — but nothing may overlap, clip or lose its scroll region under the new chrome. Check the
environment switcher, workspace switcher, avatar menu, More menu, ⌘K palette and theme switching by driving
them with Playwright.

Report: every export and signature, the `data-tour` hooks placed, anything the old chrome did that you could not
keep, and every existing screen that looks broken under the new chrome (for slice S11).
