# F-canvas — hand-off (save point)

Done and pushed earlier: panel contract (`canvas/use-panel-route.ts`, `selection.ts`, `panel-host.tsx`,
`panel-placeholder.tsx`, `use-staged-edit.ts`, `panels/registry.ts`, 14 placeholder panels, panels README),
`staged-edit-confirm.tsx`, `find-service.tsx`, canvas tools (controls, live revision, alert strip + SimulateButton,
Gimbal pill, proposed change chip, use-live-targets), `service-graph-thumbnail.tsx`, tests in `tests/redesign/canvas/`.
`review` panel is "side" (screen 14 draws it as a side card); only `add-service` is "wide".

In this commit (integrated, path typecheck + eslint clean, not yet full-suite tested): graph restyle
(`map/service-node-card.tsx`, `nodes.tsx`, `edges.tsx`, `layout.ts` LR/TB, `graph-model.ts` route folding),
`map/system-map.tsx` rewritten (URL selection, tools, TopBarActions, phone TB layout), `map/strata.ts`
(old `toolbar.tsx` deleted), `p/[slug]/page.tsx` + `canvas-screen.tsx` (empty hero → /setup).

Seen on dev server (light 1440, dark 390): graph renders, panels open, Live now badge behind panel.
Next / known issues:
- Under old chrome, TopBarActions portal overlaps the old context bar ("Connect services" over "Atlas staging");
  Find button sits under it — recheck once F-shell merges.
- Phone: bottom bar is cut off below 844px viewport (canvas height exceeds viewport under old chrome); verify after shell merge.
- Not done: full `npm run typecheck`/`lint`/`test`; visual compare in all 4 frames for 05 and each panel;
  map README update; final report to orchestrator (exports list, data-tour hooks, removed features:
  blueprint/import dialogs dropped from canvas — still in command palette; old list tabs, deploy dock, inspector).
