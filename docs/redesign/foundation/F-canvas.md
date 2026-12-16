# F-canvas — the project canvas, panel host and panel registry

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

Already in the tree for you to build on (read, do not edit): the new tokens (`src/app/globals.css`), the restyled
and new kit (`src/components/ui/` — README, and the gallery at `/redesign-kit` on your dev server; in particular
`Panel*`, `StatusBadge`, `IconTile`, `EmptyHero`), `src/components/marks/` (`ServiceMark`, `ProviderMark`,
`GimbalMark`, `StarterStackIllustration`), `src/lib/view/` (`serviceKind`, `serviceStatus`, `primaryHost`,
`groupChangeItems`…), `src/lib/stubs/`, `src/components/flow/`, `src/components/screens/{page-header,
screen-placeholder,example-data-chip,use-stub}.tsx`. If one of these is missing or broken, work around it inside
your own folder and report it — do not edit it.

The F-shell session runs at the same time on its own branch and owns `src/components/shell/**` and the
`(product)` / `p/[slug]` layouts: the top bar, and the project toolbar with the view tabs, hosting selector, cost
pill and the **Add service** button. A first pass of its helper files is already in the tree and you may import
them: `TopBarActions` / `ToolbarRight` from `@/components/shell/slots`, `useProjectHref` from
`@/components/shell/use-project-href`. `AskGimbal` (`@/components/shell/ask-gimbal`) does not exist yet — do not
import it; link to `?panel=gimbal` yourself where you need to. Until both branches are merged your canvas sits
under the old chrome (left rail, old context bar) — expected; judge only your own area, and make sure the canvas
fills whatever space its parent gives it rather than assuming the chrome's size.

## You own (exclusive)

`src/components/map/**`, `src/components/canvas/**` (new), `src/components/panels/registry.ts` and the placeholder
`src/components/panels/<name>/index.tsx` of every panel (slices replace those files later),
`src/app/(product)/p/[slug]/page.tsx` and the files colocated beside it (not its subfolders),
`tests/redesign/canvas/**`, and the existing tests that directly test files you change (grep for imports of
`@/components/map/*` and the `p/[slug]` page files; rewrite for the new structure, keep each test's intent).

## References

- Screen 05 (all four frames), `reference/sheets/dashboard-components.webp` (node card variants, zoom column,
  canvas tools), and how the canvas looks behind panels on 11, 13, 14 ("● Live now  Revision 2" top-left and the
  "Proposed change" card bottom-centre), 24–26 (compact node cards with role line, version, cost; "Planned"
  status), 37 (Crashed node), 60–62 (changed node highlighted in orange with "Scaling 3 → 4 replicas"), 01 (the
  mini graphs inside project cards), 04 / 02 (empty project). Phone frames 05, 11, 12.
- Maps: `docs/redesign/map/project-views.md` → "Canvas graph + ServiceNodeCard" and screen 05;
  `docs/redesign/map/canvas-panels.md` → "Shared components" (`CanvasPanel`, `usePanelRoute`, `useStagedEdit`,
  `ProposedChangeChip`, `LiveRevisionBadge`) and its open questions.
- Today's implementation: `src/components/map/**` (React Flow + dagre; `graph-model.ts`, `layout.ts`, `nodes.tsx`,
  `edges.tsx`, `toolbar.tsx`, `keyboard.ts`, `viewport.ts`, `dialogs.tsx`, `node-menu.tsx`, `system-map.tsx`),
  `src/app/(product)/p/[slug]/page.tsx` and its colocated files, `src/components/inspector/**` (old inspector —
  leave the folder alone; the canvas simply stops rendering it), `src/components/inspector/plan-first.tsx` (the
  plan → execute logic `useStagedEdit` wraps), `src/components/deploy/**` (the old deploy dock — stop rendering
  it on the canvas; slice S8 owns that folder), `src/components/screens/use-run-action.ts`.

## What to build

1. **Graph restyle, in place** (`src/components/map/**`): the layout stays model-computed (no dragging), keyboard
   navigation and viewport logic stay. New `ServiceNodeCard` per the component sheet: mark (`ServiceMark` via
   `serviceKind`), name, `⋯` node menu, mono sub-line (primary host from `primaryHost`, or the resource address,
   or source path), divider, footer with status (`serviceStatus` → `StatusBadge`; sandbox health carries the
   Simulated marker in its tooltip/label per D2) and right-side meta (replicas; provider for externally hosted;
   "Direct" for linked). Variants: `full` / `compact` (role line instead of address, optional version and cost on
   the right — used by environment panels) / `changed` (orange border + change line) / `selected` (orange ring) /
   `planned`. Edges: thin neutral orthogonal connectors with small endpoint dots, orange when either end is
   selected or changed; keep `.edge-live` only during a real active deployment. Dotted canvas ground (`bg-canvas`).
   Routes/ingress nodes: the design folds the public address into the service card — do not render separate route
   nodes when the route belongs to one service (keep the data available to panels); keep anything the model shows
   that the design does not (queues, mail, etc.) as ordinary resource cards with a fallback mark.
2. **Canvas tools** (`src/components/canvas/`): `canvas-controls.tsx` — the left floating column (tidy, zoom in,
   percentage, zoom out, fit, undo, redo, layers) wired to the real viewport functions; undo/redo and layers
   only if the map already supports them — otherwise omit those buttons rather than ship dead controls, and
   report. Phone: the bottom bar as drawn. `live-revision.tsx` — the bottom-right "Revision N" label and the
   top-left "● Live now  Revision N" variant, from the selected environment's deployed revision (real).
   `alert-strip.tsx` — the top-left strip (icon, title, value, "View incident ›" → `?panel=incident&alert=…`) from
   the environment's real firing alert events if any (find how `observe` reads them); hidden when there is none.
   Do not show the design's "Slow API responses 1.8 s" as fake data. The "Simulate API scaling" button →
   `?panel=simulate` (shown when a service is selected or always as "Simulate a change" — follow the frame).
   `gimbal-pill.tsx` — the floating bottom-centre "Gimbal /" pill linking to `?panel=gimbal`; `/` focuses/opens it
   on the canvas (D14) — remove the old `/` = find binding in `keyboard.ts`; Find service becomes a top-bar action
   you render through `TopBarActions` ("Connect services" → connect mode / `?panel=connection`, "Find service" →
   the existing find-node feature in a popover; shortcut `⌘K` stays the palette, so give Find `f`).
   `proposed-change-chip.tsx` — bottom-centre card when the selected environment's changeset has pending changes:
   one change → its title and cost delta, several → "N proposed changes" and the total delta (real numbers from
   `useProjectData().changesets`, with `est.`); click → `?panel=review`.
   `service-graph-thumbnail.tsx` — `ServiceGraphThumbnail({ manifest | nodes, size })`: the static mini graph for
   project cards (01): marks in small rounded tiles joined by thin lines on a dotted ground, laid out by the same
   layout function at small scale, no React Flow (plain SVG/HTML), plus the empty variant using
   `StarterStackIllustration`.
3. **Panels** — `use-panel-route.ts`:
   ```ts
   export type PanelName = "service" | "connection" | "add-service" | "service-setup" | "review" | "domains"
     | "health-checks" | "environment-create" | "environment-compare" | "incident" | "recovery" | "backups"
     | "simulate" | "gimbal";
   export function usePanelRoute(): {
     panel: PanelName | null;
     params: Readonly<Record<string, string>>;          // every other query key except env
     open(panel: PanelName, params?: Record<string, string | undefined>): void;   // push
     set(params: Record<string, string | undefined>): void;                       // replace, same panel
     close(): void;
     hrefFor(panel: PanelName, params?: Record<string, string | undefined>): string;
   };
   ```
   URL is the single source of truth (`?panel=…&service=…&tab=…`), `env` is always preserved, unknown panel names
   are ignored. Selecting a service node opens `panel=service&service=<id>`; a resource node the same with its id;
   selecting an edge opens `panel=connection&binding=<id>`. The node selected on the canvas derives from the URL
   (`service` / `resource` / `binding` params), also when another panel (domains, recovery, backups…) carries the
   id. Keep honouring the legacy `?select=<nodeId>` link by translating it. Esc closes; focus returns to the node.
   `panel-host.tsx` — `CanvasPanelHost`: renders the registered panel inside the kit `Panel` positioned as drawn
   (right side, inset from the toolbar and edges; full-screen sheet on phones), with Suspense + an error
   boundary per panel; `add-service` and `review` may ask for the wide/overlay presentation (12 covers most of the
   canvas) through a registry flag.
   `src/components/panels/registry.ts` — `PANELS: Record<PanelName, { load: () => Promise<{ default: ComponentType<PanelProps> }>; presentation: "side" | "wide"; title: string }>` using `next/dynamic` or `React.lazy`;
   `PanelProps = { params: Readonly<Record<string, string>>; close(): void }`. Create
   `src/components/panels/<name>/index.tsx` for all fourteen names, each a default export rendering a
   `PanelPlaceholder` (in `src/components/canvas/panel-placeholder.tsx`: kit `PanelHeader` + the
   `ScreenPlaceholder` message + the slice id from PLAN §3) so every panel route already opens, closes and deep
   links correctly. Add `src/components/panels/README.md` (one folder per panel, who owns which, how to register
   — "the registry is frozen; replace your folder's `index.tsx`").
   `use-staged-edit.ts` — `useStagedEdit(actionId, input)` wrapping the existing plan → execute path
   (`plan-first.tsx`, `use-run-action.ts`): `{ plan(), planning, preview (risk, cost delta, blockers), apply(),
   applying, error, reset }`, so a panel's "Done" can plan, show the cost line and stage the edit (D9). Port the
   logic; do not import inspector components.
4. **The canvas page** (`p/[slug]/page.tsx`): composes graph + controls + alert strip + live revision + proposed
   change chip + Gimbal pill + `CanvasPanelHost`. Empty project (no services/resources): the `EmptyHero` with the
   starter illustration, "Add your first service", linking to `/p/[slug]/setup`. Loading and error states. The
   old toolbar's functions: Add service/resource/route/blueprint/import → the toolbar's **Add service** button
   (shell) opens `?panel=add-service` (slice S7); keep Import and the old dialogs reachable from the node/canvas
   `⋯` menu only if trivial, otherwise drop them from the canvas and report (they remain on `/p/[slug]/source`).
   The Routes / Services / Resources list tabs of the old page are replaced by Overview (slice S5) — remove them.
5. **Tour hooks**: `data-tour="canvas-node"` on the first service node, `canvas-tools`, `gimbal-pill`,
   `proposed-change`.
6. README files for `src/components/canvas/` and an updated `src/components/map/README.md`.

## Verify

Typecheck, eslint, your tests (unit tests for `usePanelRoute` URL behaviour, the selection ↔ URL mapping,
`ServiceGraphThumbnail` layout, `useStagedEdit` state machine with a mocked action runner). On the dev server
(project `atlas`; environments `staging` — deployed — and `production` — not deployed), light and dark, 1440×900
and 390×844: compare `/p/atlas` with reference 05; open each of the fourteen `?panel=` names and confirm the
placeholder panel renders in the right place, Esc/✕ close it, and node selection follows the URL; check the
empty-project state by temporarily pointing at a project with no services if one exists (do not modify seed
data). 

Report: every export and signature, the registry shape, the `data-tour` hooks placed, every old canvas feature
you removed or relocated, and anything the design shows on the canvas that real data cannot back (so slices know).
