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
