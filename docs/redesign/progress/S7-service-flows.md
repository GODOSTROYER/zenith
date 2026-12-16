# S7 service-flows — progress

Branch `claude/redesign-s7-service-flows`. Panels: `add-service`, `service-setup`, `review`, `domains`, `health-checks`.

| # | Screen | State(s) | Status | Real data wired | Stubs used | Gaps / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 12 | Add service | 1 | todo | | | |
| 39 | Service setup | 2 | todo | | | |
| 14 | Review changes | 1 | todo | | | |
| 21 | Domains and networking | 1 | todo | | | |
| 22 | Connect a domain | 1 | todo | | | |
| 23 | Domain status | 1 | todo | | | |
| 41 | Custom domains | 2 | todo | | | |
| 40 | Health checks | 2 | todo | | | |

## Shared requests

- **`review` panel presentation** (`src/components/panels/registry.ts`, frozen): the registry gives `review` the
  `wide` presentation (covers the canvas, `bg-bg0`), but design 14 draws a 468px right-hand panel over the canvas
  with the Proposed change chip and the graph still visible. Request: `presentation: "side"`. Workaround: the panel's
  content keeps a side-panel width inside the wide presentation.

## Decisions taken (where the map left a choice)

## Verification

## Hand-off (save point, usage limit)

- Done: branch created, deps installed, seed + dev server checked (placeholders render), progress file.
- Worker briefs written (not in repo): split A = 12+39 (`panels/add-service`, `panels/service-setup`,
  `lib/view/service-flows-catalog.ts`), B = 14 (`panels/review`, `lib/client/service-flows-review.ts` — real
  client-side Discard via `project.updateManifest`), C = 21/22/23/41 (`panels/domains` with `view=`,
  `lib/client/service-flows-domains.ts` over `/api/platform/v1/environments/:id/domains`), D = 40 (`panels/health-checks`).
- Workers stopped early; only partial drafts committed: `panels/health-checks/status-card.tsx`, `lib/view/service-flows-{health,review}.ts` (unreviewed, unwired). Next: relaunch the four workers.
- Nothing broken at this commit (panels are still the Wave 0 placeholders).
