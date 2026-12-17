# components/canvas — the project canvas around the graph

The project home (`/p/[slug]`, screen 05) is the service graph
(`components/map/`) plus what floats over it, and the right-hand panels
addressed by the URL. Everything here is Wave 0 and **frozen** for slices
(PLAN §4): need a change, file a shared request.

| File | What |
| --- | --- |
| `use-panel-route.ts` | `usePanelRoute()`, `PanelName` — the only reader/writer of `?panel=…` (env always kept) |
| `selection.ts` | URL ↔ canvas selection: `selectionFromRoute`, `routeForNode`, `routeForBinding`, legacy `?select=` |
| `panel-host.tsx` | `CanvasPanelHost` — renders `PANELS[panel]` (`components/panels/registry.ts`) in the kit `Panel`, Suspense + error boundary per panel |
| `panel-placeholder.tsx` | what every panel shows until its slice lands |
| `use-staged-edit.ts` | `useStagedEdit(actionId, input)` — plan → preview (risk, est. cost, blockers) → apply, for a panel's "Done" (D9) |
| `staged-edit-confirm.tsx` | `StagedEditConfirm` — the same flow as a small dialog body (connect, remove) |
| `find-service.tsx` | top-bar "Find service" popover (`f`) and "Connect services" toggle |
| `canvas-controls.tsx` | floating auto layout / zoom / fit / undo / redo / layers column and the phone bottom-bar menu |
| `live-revision.tsx` | "Revision N" corner label and "● Live now  Revision N" badge, from the environment's deployed revision |
| `alert-strip.tsx` | top-left strip for real firing alerts → `?panel=incident`; `SimulateButton` → `?panel=simulate` |
| `gimbal-pill.tsx` | bottom-centre "Gimbal /" pill → `?panel=gimbal`; `/` opens it on the canvas (D14) |
| `proposed-change-chip.tsx` | bottom-centre "Proposed change" card from the environment's changeset → `?panel=review` |
| `use-live-targets.ts` | node ids a running deployment is touching (the `.edge-live` pulse) |
| `service-graph-thumbnail.tsx` | `ServiceGraphThumbnail` — static mini graph for project cards (01), no React Flow |

Rules: the URL is the single source of truth for what is open and selected;
no component here keeps its own copy. Real data only — the design's example
alert ("Slow API responses 1.8 s") and "Slow" status are not drawn unless a real
source says so. Tour hooks: `data-tour="canvas-node"` (first service node),
`canvas-tools`, `gimbal-pill`, `proposed-change`.
