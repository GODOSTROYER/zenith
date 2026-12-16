# components/panels — canvas panels

One folder per panel, opened over the project canvas by the URL
(`/p/<slug>?panel=<name>&…`, PLAN §3 "Canvas panels"). `registry.ts` maps each
name to a lazily loaded component; `CanvasPanelHost`
(`@/components/canvas/panel-host`) renders it inside the kit `Panel` — right-hand
card at ≥1024px, full-screen sheet on phones — with its own Suspense and error
boundary.

**The registry is frozen; replace your folder's `index.tsx`.** It must keep a
default export taking `PanelProps` (`{ params, close }`) and render the panel's
inside: `PanelHeader`, `PanelBody`, `PanelFooter` from `@/components/ui/panel`.
The host already supplies the `Panel` shell, ✕/Esc and focus return. Put
everything else the panel needs in the same folder.

| `panel=` | Params | Screens | Owner |
| --- | --- | --- | --- |
| `service` | `service` (or `resource`), `tab` | 11, 20, 17, 18, 19, 37 | S6 |
| `connection` | `binding` | 13 | S6 |
| `add-service` (wide) | `category` | 12 | S7 |
| `service-setup` | `item` | 39 | S7 |
| `review` (wide) | — | 14 | S7 |
| `domains` | `service`, `view`, `domain` (and `route` for a route node the canvas draws on its own) | 21, 22, 23, 41 | S7 |
| `health-checks` | `service` | 40 | S7 |
| `environment-create` | — | 25 | S9 |
| `environment-compare` | `from`, `to` | 26 | S9 |
| `incident` | `alert` | 28 | S9 |
| `recovery` | `service` | 29 | S9 |
| `backups` | `resource`, `view`, `backup` | 51, 52, 53 | S9 |
| `simulate` | `service`, `view` | 60, 61, 62 | S10 |
| `gimbal` | `ask`, `context` | Ask Gimbal | S10 |

Rules:

- Read and write the URL only through `usePanelRoute()` (`@/components/canvas/use-panel-route`):
  `open(name, params)` pushes, `set(params)` replaces within the open panel,
  `close()` clears, `hrefFor(name, params)` builds a link. `env` is always kept.
- Any panel whose params carry `service`, `resource`, `route` or `binding`
  selects that element on the canvas — no extra wiring needed.
- A panel's "Done" stages its edit through `useStagedEdit(actionId, input)`
  (`@/components/canvas/use-staged-edit`): plan → show risk and est. cost →
  apply (PLAN D9).
