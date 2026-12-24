# Zenith UI redesign — plan

Integration branch: `claude/stoic-thompson-dqakcz` (cut from `master` at `e8d3a65`). Nothing merges to `master`
from this effort without the owner's say-so.

This file is the contract every worker session builds against. Read it fully before touching code.
Companions:

- [`PROGRESS.md`](PROGRESS.md) — every screen, its route, its slice, its status, and the ledger of stubs.
- [`map/*.md`](map/) — per-screen design → code maps (layout, what backs each control today, what is missing).
- [`reference/`](reference/) — the design itself: `screens/<NN>-<slug>[-stateK].<frame>.webp`
  (`desktop-light`, `desktop-dark`, `phone-light`, `phone-dark`), `text/` (exact copy), `sheets/` (components,
  brand marks, icons), `index.json`.

## 1. What changes

The left rail and context bar ("Revision Object workbench") are replaced by the new design:

- **Top bar.** Workspace level: mark, workspace name, centre tabs **Projects / Usage / Settings**, Ask Gimbal,
  theme, avatar menu. Project level: `← Projects / <Project>`, an **environment pill**, page actions, Share.
- **Project toolbar** under the top bar: hosting selector, view tabs **Canvas / Overview / Deploys / Logs /
  Metrics**, estimated cost, **Add service**.
- **Canvas** is the project home: the service graph with a floating tool column and Gimbal pill. Service work
  happens in a **right-hand panel** over the canvas (full-screen sheet on phones), addressed by the URL.
- **Focused flows** (new project, first service, connect GitHub, cloud accounts, manifest, plan, drift, release
  draft, readiness) use a minimal top bar and a centred column.
- New palette (white / near-black surfaces, one orange accent with dark text on it), sans page titles, larger radii.

67 screens, 107 states, each drawn in light and dark, desktop (1440) and phone (390).

## 2. Decisions already taken

These are settled so that eleven sessions do not each decide differently. Each can be reversed by the owner;
record a reversal here, not in code comments.

| # | Decision | Why |
| --- | --- | --- |
| D1 | **Existing URLs stay** wherever a route already serves the purpose (`/overview`, `/p/[slug]`, `/p/[slug]/deploys`, `/workspace`, `/account`…). New paths only for new surfaces. Replaced routes redirect. | Links, tests, docs and the CLI reference them. |
| D2 | **Honesty labels stay** even where the design omits them: `est.` on every price, "Simulated" on sandbox health/logs, provider availability (Available / Preview / Planned) as in `docs/LIMITATIONS.md`. | Product rule in `PRODUCT.md`; the design uses illustrative numbers. |
| D3 | **Backend is frozen.** No change to persistence, the engine, actions, providers or existing API contracts. Missing functionality is a typed **stub** (§6). The one allowance: a slice may add a *new* read-only route or server derivation that only composes existing store queries, when its brief lists it. | This is a UI effort; the stub ledger is the backlog for the backend. |
| D4 | **Token names stay; values change.** Existing screens re-skin through `bg0…bg3`, `line`, `ink*`, `signal`, `ok/warn/err/info`. New tokens are additive. | One edit re-skins ~60 existing routes. |
| D5 | Roles display as **Owner / Admin / Developer / Viewer** (`admin`+ownerId / `admin` / `editor` / `viewer`). Per-project membership and per-person environment permissions do not exist: shown read-only, derived from role and environment policy, backed by stubs. | No authorization model change in a UI effort. |
| D6 | Status vocabulary is **Online / Degraded / Crashed / Linked / Planned / Not deployed** (+ deployment states). "Slow" appears only from a latency stub and always with the example-data label. | Only these can be derived from real data. |
| D7 | Themes: Light and Dark as drawn. **AMOLED and System stay** in the avatar menu; AMOLED is Dark with black surfaces. | Existing preference key `zenith-theme` must keep working. |
| D8 | Page titles are **sans** (the UI face). Instrument Serif remains for the landing only. | As drawn. |
| D9 | **Plan-first survives.** Panel "Done" stages an edit through the existing plan step (`useStagedEdit`); Production deploys keep the typed confirmation / approval path, rendered inline in the new Review changes panel. | Product law; the design shows the happy path. |
| D10 | Landing (`src/app/_landing`, `/`), legal, waitlist, admin, hosted gateway and `/gimbal` are **out of scope**. Auth pages only inherit tokens. | Not in the design. |
| D11 | Destinations with no tab in the design stay reachable: workspace-level ones from the **avatar menu** and the **Settings index**; project-level ones from a **More (⋯) menu** at the end of the view tabs; all from the command palette. Nothing is deleted in this effort. | No dead ends; see §3. |
| D13 | The assistant is called **Gimbal** in the UI (as drawn). The engine is still Navigator: the typed-action planner with its autonomy dial and approvals, opened as the `gimbal` canvas panel and from "Ask Gimbal". It is not a general chat assistant. The violet Navigator accent retires; `nav-accent` keeps its name and takes the accent-text value. | The design says Gimbal everywhere; `navigator/README.md` rules out free chat. |
| D14 | On the canvas `/` opens Gimbal (as drawn); Find service is the top-bar button and ⌘K. | Shortcut clash found in mapping. |
| D15 | "Simulation" (60–62) is the designed what-if view. The existing "Simulated" label keeps meaning the Sandbox provider. Cost in a simulation is the real plan-mode estimate; load/CPU projections are example data and labelled. | Two meanings of one word; only cost is real. |
| D16 | Routes the design **replaces** keep working until Wave 2: the orchestrator adds each redirect only after the replacement is verified. No slice deletes or redirects an old route. | Parallel sessions cannot see each other's work. |
| D12 | Cloud accounts are project-scoped (`/p/[slug]/cloud-accounts`) with a workspace list at `/workspace/cloud-accounts`. Manifest YAML is a read-only view; JSON editing stays on Source. | From the setup map. |

## 3. Routes

`(product)` group unless noted. **New** routes are scaffolded in Wave 0 as placeholders; slices fill them.

### Workspace level — top bar with tabs

| Route | Screen(s) | Slice |
| --- | --- | --- |
| `/overview` | 01 Projects, 02 first sign-in (empty), 54 tour | S1 (tour: S10) |
| `/projects/new` **new** | 03 New project, 55 walkthrough | S1 (tips: S10) |
| `/usage` **new** | 06 Usage | S1 |
| `/usage/billing` **new**, `/usage/billing/[project]` **new** | 42 Usage & billing (2 states) | S1 |
| `/workspace` | Settings index (derived) | S2 |
| `/workspace/team` **new** | 30 Team & access, 31 Invite (sheet), 32 Manage access (sheet) | S2 |
| `/workspace/approvals` **new** | 43 Production approvals | S2 |
| `/workspace/audit` **new** | 44 Audit log | S2 |
| `/workspace/cloud-accounts` **new** | 34 (workspace list), 46 Connection health | S3 |

### Project level — project bar + toolbar

| Route | Screen(s) | Slice |
| --- | --- | --- |
| `/p/[slug]` | 05 Canvas + every panel (below) | Wave 0 (canvas), panels by slice |
| `/p/[slug]/overview` **new** | 07 Overview | S5 |
| `/p/[slug]/overview/alerts` **new** | 27 Alerts and health | S5 |
| `/p/[slug]/deploys` | 08 Deploys | S8 |
| `/p/[slug]/deploys/[deploymentId]` **new** | 15, 15b, 15c, 16, 16b, 36, 50 | S8 |
| `/p/[slug]/deploys/restore` **new** | 38 Restore a revision | S8 |
| `/p/[slug]/deploys/source` **new** | 45 Source activity | S8 |
| `/p/[slug]/logs` **new** | 09 Logs | S5 |
| `/p/[slug]/metrics` **new** | 10 Metrics | S5 |
| `/p/[slug]/observe` | redirects to `/p/[slug]/logs` | S5 |

### Project level — focused flows (minimal bar)

| Route | Screen(s) | Slice |
| --- | --- | --- |
| `/p/[slug]/setup` **new** | 04 First service | S3 |
| `/p/[slug]/setup/review` **new** | 04b Review first service | S3 |
| `/p/[slug]/setup/deploy/[deploymentId]` **new** | 04c, 04d, 04e | S3 |
| `/p/[slug]/setup/github` **new** | 33 Connect GitHub | S3 |
| `/p/[slug]/cloud-accounts` **new** | 34 Cloud accounts | S3 |
| `/p/[slug]/plan` **new** | 35b Infrastructure plan | S4 |
| `/p/[slug]/plan/manifest` **new** | 35a Application manifest | S4 |
| `/p/[slug]/plan/drift` **new** | 47 Infrastructure drift | S4 |
| `/p/[slug]/draft` **new** | 48 Release draft | S4 |
| `/p/[slug]/draft/readiness` **new** | 49 Deployment readiness | S4 |

### Canvas panels — `/p/[slug]?panel=<name>&…`

One registry (`src/components/panels/registry.ts`, Wave 0, frozen) maps a name to a lazily loaded component in
`src/components/panels/<name>/`. Parameters are plain query keys; `usePanelRoute()` is the only reader/writer.

| `panel=` | Params | Screen(s) | Slice |
| --- | --- | --- | --- |
| `service` | `service`, `tab=summary\|configuration\|variables\|scaling` | 11, 20, 17, 18, 19, 37 (failure state of Summary) | S6 |
| `connection` | `binding` | 13 | S6 |
| `add-service` | `category` | 12 | S7 |
| `service-setup` | `item` | 39 | S7 |
| `review` | — | 14 | S7 |
| `domains` | `service`, `view=overview\|connect\|status\|custom`, `domain` | 21, 22, 23, 41 | S7 |
| `health-checks` | `service` | 40 | S7 |
| `environment-create` | — | 25 | S9 |
| `environment-compare` | `from`, `to` | 26 | S9 |
| `incident` | `alert` | 28 | S9 |
| `recovery` | `service` | 29 | S9 |
| `backups` | `resource`, `view=list\|schedule\|restore\|verify`, `backup` | 51, 52, 53 | S9 |
| `simulate` | `service`, `view=setup\|running\|results` | 60, 61, 62 | S10 |
| `gimbal` | `ask` (optional prefilled question), `context` | "Ask Gimbal", the canvas pill, "Why did it stop?" | S10 |

24 Environment switcher is a popover on the environment pill (Wave 0). 56 "Explain this screen" is a mode of
the guide layer (S10).

### Existing destinations with no place in the design (D11)

See §3a at the end of this file. One table, `src/components/shell/destinations.ts` (Wave 0), lists every
destination — workspace tabs, the Settings sub-navigation, avatar-menu items, project view tabs, the project More
menu — and the top bar, `SettingsNav` and the command palette all read it. No screen hardcodes a nav list.

## 4. Architecture — where things live

The repo's rules still hold (`docs/DESIGN.md`, `src/components/README.md`): the kit is the only source of
primitives; a route folder keeps only its own files; anything a second route needs moves to
`src/components/<area>/`; tokens only, never a hardcoded colour.

```
src/app/globals.css                 tokens (values change, names stay)                      Wave 0
src/components/ui/                  domain-free primitives                                  Wave 0, then FROZEN
src/components/marks/               ServiceMark, ProviderMark, GimbalMark, ZenithMark       Wave 0, then FROZEN
src/components/shell/               TopBar, WorkspaceTabs, AvatarMenu, ProjectBar,
                                    ProjectToolbar, EnvironmentPill, HostingSelector,
                                    ViewTabs, shell-routes.ts, slots                        Wave 0, then FROZEN
src/components/map/                 the service graph (restyled in place, not forked)       Wave 0, then FROZEN
src/components/canvas/              panel host, usePanelRoute, useStagedEdit, canvas chips,
                                    tool column, Gimbal pill, alert strip, graph thumbnail  Wave 0, then FROZEN
src/components/panels/registry.ts   panel name → lazy component                             Wave 0, then FROZEN
src/components/panels/<name>/       one folder per panel                                    the slice that owns it
src/components/flow/                FocusedFlow layout, ChoiceList, ConfirmPage, EstimateCard Wave 0, then FROZEN
src/components/screens/             domain-aware shared pieces (PageHeader, ExampleDataChip,
                                    MemberIdentity, DataRows…)                              Wave 0, then FROZEN
src/lib/view/                       pure selectors: manifest/payload → what the design shows Wave 0 core; slices add own files
src/lib/stubs/                      typed stubs for everything the backend lacks            Wave 0 creates all; slices refine their own
src/app/(product)/**/page.tsx       screens                                                 the slice that owns the route
```

**Frozen means**: after Wave 0 lands, a slice does not edit these paths. If a shared piece is wrong or missing,
the slice (a) builds what it needs inside its own folder, (b) records a line under "Shared requests" in its
progress file, and (c) messages the orchestrator, who makes the shared change once and tells the affected slices.
This is how nothing gets built twice and no two branches fight over one file.

### 4.1 Tokens

Names and meaning (values are sampled from the reference by the Wave 0 tokens worker and recorded in
`docs/DESIGN.md`):

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `bg0` | white | ≈`#1a1816` | page ground |
| `bg1` | white | ≈`#1a1816` | chrome (top bar, toolbar) |
| `bg2` | white | ≈`#211f1d` | card / panel |
| `bg3` | white | ≈`#2a2827` | overlay, raised control |
| `canvas` **new** | ≈`#fafafa` | ≈`#141414` | canvas ground, graph thumbnails |
| `inset` **new** | ≈`#f5f5f5` | one step above the card | sunken tile, hover fill, table header, segmented track |
| `line`, `line-strong`, `control-line` | ≈`#e8e8e8` … | ≈`#363432` … | hairlines / control borders |
| `ink`, `ink-mute`, `ink-faint` | ≈`#191715` … | ≈`#faf8f6` … | text |
| `signal` | ≈`#ff5e1e` | same | primary fill, selection, proposed change |
| `on-signal` | dark ink | dark ink | text on `signal` (the design uses dark text on orange; ≥4.5:1) |
| `signal-text` **new** | darker orange, ≥4.5:1 on white | lighter orange, ≥4.5:1 on dark | accent *text* and links |
| `signal-dim` | pale orange tint | dark orange tint | selected tab / row / card fill |
| `ok`, `warn`, `err`, `info`, `prod`, `*-dim` | from the design | from the design | status only, never brand |
| `nav-accent` | kept | kept | legacy Navigator screens only |

Radii: control 6, card/panel 10, chip 999 where the design shows pills (workers confirm against the reference).
Because cards and page share a surface in Light, hover and selection use `inset` / `signal-dim`, not `bg2`/`bg3`;
the tokens worker codemods `hover:bg-bg2|bg3` accordingly. `tests/ui/theme-contrast.test.ts` is updated in the
same change and must pass in all three themes.

### 4.2 Kit (`src/components/ui/`)

Existing primitives keep their names and props (restyle only; additive variants allowed). New primitives, with
the names every slice uses:

| Primitive | Purpose (screens) |
| --- | --- |
| `Panel`, `PanelHeader` (variants `entity` / `task` / `icon` / `page`), `PanelBody`, `PanelFooter`, `PanelSection` | the right-hand panel shell; side card ≥1024px, full-screen sheet below |
| `KeyValueList`, `KeyValueRow` (static, mono, select, editable, link) | every panel and detail card |
| `SectionHeader` | title (+icon) + right action |
| `ToggleRow` | label + help + state word + `Switch` |
| `ChoiceCard`, `ChoiceList` | radio cards (size, recovery option, domain choice), chevron lists (first service) |
| `Stepper` | − n + |
| `StatTile` | plain / sparkline / selectable metric tile |
| `StatusBadge` | dot + word (+ secondary text, + chevron); tones `ok warn err info idle running` |
| `StepList` | Build / Deploy / Verify steps with state and duration; `ProgressChecklist` variant |
| `TimeSeriesChart` | one series, fill, dashed markers, threshold line, shaded window (10, 27, 28, 62) |
| `SearchField` | input with icon and `/` hint |
| `Avatar` | image or initials, sizes sm/md |
| `IconTile` | tinted rounded square holding a mark or icon |
| `ListRow` | hairline row with trailing chevron; collapses to two lines on phones |
| `StackBar` | n-segment cost bar (06) |
| `CoachMark` | dark anchored popover with step count (54–56) |
| `EmptyHero` | illustration + title + body + primary + link (02, 04) |
| `AddressField` | mono value + copy + open |

`Tabs` gains the underline style; `SegmentedControl` gains the tinted-selected and full-width styles; `Button`
variants: `primary` (orange, dark text), `quiet` (bordered), `ghost`, `danger`, plus `link` (accent text + arrow).

### 4.3 Shell

`src/components/shell/shell-routes.ts` is the single declarative table from pathname to chrome:

```ts
type ShellMode =
  | { level: "workspace"; tabs: boolean; back?: { href: string; label: string } }
  | { level: "project"; toolbar: boolean }           // toolbar=false → focused flow
  | { level: "focused"; back?: { href: string; label: string }; close?: string };
export function resolveShell(pathname: string): ShellMode;
```

Pages never render chrome. They contribute controls through slots (the existing `ChromeSlot` portal pattern):
`<TopBarActions>` (right side of the top bar: Connect services, Find service, Simulate changes, Exit simulation…)
and `<ToolbarRight>` (replaces `Est. $ / Add service` — e.g. Compare / Preview on non-production). The
environment is still carried by `?env=` → `localStorage` → first environment; every project link is built with
`useProjectHref(view, params)` so the environment and panel state survive navigation.

### 4.4 Canvas and panels

- The graph is the existing `src/components/map/**` (React Flow + dagre, model-computed layout) with the new
  node card, edges and tool column. Selection is URL state: selecting a node sets `?panel=service&service=<id>`.
- `CanvasPanelHost` renders the registered panel for `?panel=`; Esc and ✕ clear it; focus returns to the node.
- `useStagedEdit(actionId, input)` wraps the existing plan → execute path for panel edits (D9).
- `ProposedChangeChip` (bottom centre) and `LiveRevisionBadge` (top left) read the changeset already in
  `useProjectData()`.

### 4.5 View models (`src/lib/view/`)

Pure functions from real payloads to what the design shows, unit-tested, no React: `serviceStatus()`,
`serviceKind()` (label + mark), `primaryHost()`, `roleLabel()`, `deployPhases()` (prepare/provision/release/verify
→ Build/Deploy/Verify), `money()`. A screen never re-derives these inline.

## 5. Stubs — the frontend/backend ledger

Everything the design needs that the backend does not provide is a typed stub in `src/lib/stubs/<domain>.ts`,
created in Wave 0 from the maps' stub lists so no slice waits on another.

```ts
// src/lib/stubs/define.ts
export interface StubInfo {
  id: `${string}.${string}`;      // "metrics.series"
  kind: "read" | "write";
  summary: string;                // what the real thing would do
  screens: string[];              // ["10", "27", "62"]
  replaceWith: string;            // nearest real backend, path
  label: string;                  // the honest text shown while it is a stub
}
export interface StubRead<T> { data: T; provenance: "example"; stubId: string }
export interface StubUnavailable { ok: false; reason: "not_available"; stubId: string; message: string }
export function readStub<A extends unknown[], T>(info: StubInfo, example: (...args: A) => T):
  ((...args: A) => Promise<StubRead<T>>) & { info: StubInfo };
export function writeStub<A extends unknown[]>(info: StubInfo):
  ((...args: A) => Promise<StubUnavailable>) & { info: StubInfo };
```

Rules:

1. **Read stubs** return deterministic example data. Any region rendering it shows `ExampleDataChip`
   ("Example data") — once per card or section, not per number.
2. **Write stubs change nothing** and say so: the control stays live, the flow opens as drawn, and the final step
   calls `useStubAction(stub)`, which shows one shared notice — "<label>. Nothing was changed." A stubbed control is
   never a dead button and never fakes success.
3. Where real data exists, wire it; a stub is only for what the map marks MISSING or the missing part of PARTIAL.
4. `src/lib/stubs/registry.ts` lists every stub. `npm run redesign:stubs` prints the ledger; `PROGRESS.md`
   carries it. Removing a stub because the real thing now exists is the definition of backend progress.

## 6. Waves and slices

**Wave 0 — foundation.** Step 0a was built on the integration branch; step 0b runs as two foundation sessions
(`foundation/F-shell.md`, `foundation/F-canvas.md`) on their own machines and branches, merged by the orchestrator:

| Step | Worker | Owns |
| --- | --- | --- |
| 0a | Tokens + kit restyle | `globals.css`, existing `ui/*`, `tests/ui/theme-*`, fonts |
| 0a | Kit additions | new `ui/*` primitives listed in §4.2 + their tests |
| 0a | Marks + stubs + view models | `components/marks/**`, `public/marks/**`, `lib/stubs/**`, `lib/view/**`, `screens/example-data-chip.tsx` |
| 0b | Shell | `components/shell/**`, `(product)/layout.tsx`, `p/[slug]/layout.tsx`, 24 environment switcher |
| 0b | Canvas + panel host | `components/map/**`, `components/canvas/**`, `components/panels/registry.ts` + placeholders, `p/[slug]/page.tsx` (05) |
| 0b | Flows + scaffolding | `components/flow/**`, `screens/page-header.tsx` etc., placeholder `page.tsx` for every **new** route in §3 |

**Wave 1 — slices**, one cloud session per slice, all in parallel from the Wave 0 commit. Each session is a lead
plus at most four workers at a time on its own machine (§7.6).

| Slice | Screens | Owns (exclusive) | Stub domains owned |
| --- | --- | --- | --- |
| **S1 workspace-home** | 01, 02, 03, 06, 42 | `(product)/overview/**`, `(product)/projects/**`, `(product)/usage/**`, `components/workspace/project-card*` | `projects`, `usage`, `billing` |
| **S2 team-access** | 30, 31, 32, 43, 44, Share sheet, Settings index | `(product)/workspace/{page.tsx,team,approvals,audit,general}/**`, `components/workspace/**` (except S1's), `components/audit/**` | `access`, `members`, `approvals`, `audit` |
| **S3 setup** | 04, 04b–e, 33, 34, 46 | `p/[slug]/setup/**`, `p/[slug]/cloud-accounts/**`, `(product)/workspace/cloud-accounts/**` | `firstService`, `github`, `connections` |
| **S4 plan-release** | 35a, 35b, 47, 48, 49 | `p/[slug]/plan/**`, `p/[slug]/draft/**` | `manifest`, `plan`, `drift`, `readiness`, `release` |
| **S5 project-views** | 07, 27, 09, 10 | `p/[slug]/{overview,logs,metrics,observe}/**` | `metrics`, `logs`, `health`, `notices`, `alerts` |
| **S6 service-inspector** | 11, 20, 17, 18, 19, 13, 37 | `components/panels/{service,connection}/**` | `services`, `bindings` |
| **S7 service-flows** | 12, 39, 14, 21, 22, 23, 41, 40 | `components/panels/{add-service,service-setup,review,domains,health-checks}/**` | `catalog`, `domains`, `healthChecks`, `resources` |
| **S8 deploys** | 08, 15, 15b, 15c, 16, 16b, 36, 38, 45, 50 | `p/[slug]/{deploys,revisions}/**`, `components/deploy/**` | `deployments`, `revisions`, `sources` |
| **S9 environments-recovery** | 25, 26, 28, 29, 51, 52, 53 | `components/panels/{environment-create,environment-compare,incident,recovery,backups}/**` | `environments`, `promotions`, `incidents`, `recovery`, `backups` |
| **S10 guide-simulation-gimbal** | 54, 55, 56, 60, 61, 62, Gimbal entry points | `components/guide/**`, `components/panels/{simulate,gimbal}/**`, `components/gimbal/**`, `components/navigator/**`, `(product)/guide/**`, `p/[slug]/navigator/**` | `tour`, `simulation`, `gimbal` |
| **S11 legacy-and-quality** | every existing route not redrawn; tests; docs | `p/[slug]/{source,repository,security,activity,settings}/**`, `(product)/{platform,apps,account,integrations,invite,agent}/**`, `(auth)/**`, `onboarding/**`, `tests/**` not owned by a slice, `docs/{DESIGN,OWNERSHIP,zenith-app-design-contract}.md`, `scripts/screenshots.ts` | — |

A slice also owns any existing test that imports a file it owns, and writes new tests under
`tests/redesign/<slice>/`.

**Wave 2 — integration**, by the orchestrator: merge slice branches, apply shared requests, de-duplicate anything
two slices built locally, full verification, update `PROGRESS.md`.

## 7. Rules for every worker session

1. **Stay in your paths.** The table above is exclusive. Read anything; write only what you own.
2. **Design is the spec; the map is the wiring.** Open the reference frames for each screen (all states, light and
   dark, desktop and phone) and the screen's section in `map/`. Copy comes from `reference/text/`, adjusted only
   where D2/D5/D6 require.
3. **Reuse before you build.** Kit → `components/flow|canvas|screens|marks` → your folder. If you are about to
   write a second copy of something, stop and file a shared request.
4. **Every state**: loading, empty, error, restricted (viewer role), populated; light and dark; 1440 and 390.
   Use the `ui-polish-guard` skill when building or reviewing a surface.
5. **No dead controls, no fake success, no unlabelled example data** (§5).
6. **Machine budget — hard rule.** An earlier session exhausted its machine by running six workers, a dev server
   and browsers at once. Per session: at most **four** workers at a time (three while a full typecheck or the
   whole test suite runs), **one** dev server, **one** Chromium at a time (screenshot runs are queued, never
   parallel, and the browser is closed afterwards), no parallel test runs. The full typecheck takes about three
   minutes — only the session lead runs `npm run typecheck` / `npm test`, at integration points; workers use
   `node scripts/redesign/typecheck-paths.mjs <paths>`, `npx eslint <paths>`, `npx vitest run <paths>`. Delete
   `.next` if disk runs low. Work is split across sessions precisely so that no one machine carries it all.
7. **Running the app**: `ZENITH_DEMO_MODE=1 ZENITH_STORE=file ZENITH_FAST=1 npm run seed` once, then
   `ZENITH_DEMO_MODE=1 ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_PLATFORM_DB=pglite npm run dev`
   (port 3400, workspace "Kepler Labs", project `atlas`). Seed before starting the server, not after.
   Screenshot with the preinstalled Playwright and compare against the reference frame side by side.
8. **Commits**: small, on your slice branch, staged by path (never `git add -A`). Do not commit screenshots.
9. **Progress**: keep `docs/redesign/progress/<slice>.md` current — per screen: status
   (`todo` / `built` / `verified`), what is wired to real data, which stubs it uses, known gaps, shared requests.
10. **Done means**: typecheck, lint and tests pass on your branch; every screen in your slice is `verified` in
    both themes and both widths or has a written reason; branch pushed; the orchestrator told.

## 3a. Existing routes and their place in the new navigation

From `map/guided-sim-legacy.md` (Part 2 has the full table with one line per route).

| Existing route | Treatment | Reached from |
| --- | --- | --- |
| `/`, `/login` `/signup` `/forgot-password` `/reset-password`, `/waitlist`, `/privacy`, `/terms`, `/admin/**`, `/preview/**`, `/gimbal` | Untouched (auth pages inherit tokens) | as today |
| `/overview`, `/workspace`, `/p/[slug]`, `/p/[slug]/deploys` | Replaced in place by the new screens | Projects tab, Settings tab, project card, Deploys tab |
| `/onboarding` | Replaced by 02/03/04; redirect in Wave 2 | Projects › New project |
| `/guide` | Replaced by the tour (54–56); redirect in Wave 2 | avatar menu › Take the tour |
| `/p/[slug]/observe` | Replaced by Logs / Metrics / Alerts; redirect in Wave 2 | view tabs |
| `/p/[slug]/revisions` | Replaced by Deploys + Restore a revision; redirect in Wave 2 | Deploys tab |
| `/p/[slug]/repository` | Replaced by Connect GitHub + inspector Configuration + Source activity; redirect in Wave 2 | inspector, Deploys |
| `/p/[slug]/navigator` | Replaced by the `gimbal` panel; redirect in Wave 2 | Gimbal pill, Ask Gimbal |
| `/p/[slug]/activity` | Moves to `/workspace/audit?project=<slug>`; redirect in Wave 2 | project More › Activity |
| `/p/[slug]/source` | Reskin | project More › Manifest; 35a "Edit" |
| `/p/[slug]/security` | Reskin | project More › Security |
| `/p/[slug]/settings` | Reskin; environment, secret and connection sections link to their new panels | project More › Project settings |
| `/account`, `/account/mfa/**` | Reskin (MFA as focused flows) | avatar menu › Account |
| `/invite`, `/agent/link`, `/apps/accept` | Reskin as focused flows | emailed / CLI links |
| `/apps/**` | Reskin | avatar menu › Hosted apps |
| `/integrations`, `/platform/plugins`, `/platform/source` | Reskin, under Settings › Integrations | Settings sub-nav |
| `/platform`, `/platform/operations/[id]`, `/platform/deployments/[id]`, `/platform/environments/**`, `/platform/readiness`, `/platform/runbooks/**`, `/platform/runners`, `/platform/standing-grants`, `/platform/placement`, `/platform/settings` | Reskin, under Settings › Platform | Settings sub-nav |
| `/platform/releases/**` | Reskin; linked from Production approvals (43) | Settings › Approvals |
| `/platform/connections/**` | Reskin now; folds into `/workspace/cloud-accounts` in Wave 2 | Settings › Cloud accounts |
| `/platform/coding-agent/**` | Reskin | Settings › Gimbal › Repository analysis |

"Reskin" means: correct under the new top bar and Settings/Project chrome, new tokens and kit, page header in the
new style, no layout redesign. S11 owns all of it and skips the routes marked Replaced.


**Status of the redirects (24 Dec 2026).** Redirected: `/guide` → `/overview?tour=workspace`, `/p/[slug]/navigator` →
`?panel=gimbal` (carries `ask`/`goal` and context), `/p/[slug]/activity` → `/workspace/audit?project=<slug>`. Kept working,
because the new screens do not yet offer everything the old page does (D16):

| Route | What only it can do today | Where it should move before the redirect |
| --- | --- | --- |
| `/p/[slug]/observe` | delete an alert rule; alert history with per-channel delivery results | `/p/[slug]/overview/alerts` |
| `/p/[slug]/revisions` | compare any two revisions; view a revision's manifest; load one into the working copy; promote any revision to any environment | Deploys / restore / `environment-compare` |
| `/p/[slug]/repository` | detach the project's repository; "Stage this commit" | `/p/[slug]/setup/github` or the inspector's Configuration tab |
| `/onboarding` | create a first workspace (the only path when a user has none); blueprint gallery; compose import | `/projects/new` and a first-workspace step |
