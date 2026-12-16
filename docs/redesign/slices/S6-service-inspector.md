# S6 — service inspector

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **11 Service inspector** / **20 Service summary** (the Summary tab), **17 Service configuration**, **18 Variables and secrets**, **19 Resources and scaling**, **13 Service connections**, **37 Service health** (the Summary tab in a failure state, 2 states).
Map: `map/canvas-panels.md` — sections 11/20, 17, 18, 19, 13; `map/deploy-recovery.md` — section 37.

## You own (exclusive)

- `src/components/panels/service/**` (panel `service`, tabs summary / configuration / variables / scaling)
- `src/components/panels/connection/**` (panel `connection`)
- `src/lib/view/service-inspector-*.ts`, `src/lib/client/service-inspector-*.ts`
- Stub domains: `services`, `bindings`
- The old inspector (`src/components/inspector/**`) is your reference for how edits become actions; port its logic, do not import its components into the new panels. Leave the folder in place (the orchestrator removes it in Wave 2 once nothing imports it).
- `tests/redesign/service-inspector/**` and any existing test that imports a file you own
- `docs/redesign/progress/S6-service-inspector.md`

Everything else is read-only (playbook §3).

## Suggested split (at most four workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 11/20, 37 | Summary: facts (real), CPU/Memory tiles (example data), connections list (real bindings via `bindingFacts`), latest revision, View logs / View metrics links; failure state from real health/deployment state, with restart on the existing simulated action shown as one honest result (no fake progress steps). |
| B | 17 | Source (real git fields; "Change repository" → `/p/[slug]/setup/github`), build and run (runtime / build / start are not manifest fields → stubs), automatic deploys (stub, toggle disabled with reason or stub notice), advanced: remove service, restart. Use `useStagedEdit` for real edits (D9). |
| C | 18 | Variables / Secrets segmented; real env vars and the real secrets API (names only, never values); binding-provided variables shown as linked; Import .env on a stub. |
| D | 19, 13 | Scaling: the real sizes from the pricing table (not the design's two cards), replicas stepper, autoscaling on a stub, estimate block from real pricing. Connection panel: diagram, facts, "Test connection" on a stub, Disconnect via the real binding action. |

## Notes specific to this slice

- Known backend quirk from the map: `system.updateService` drops `dockerfile`/`contextDir` when repo or branch changes — send the full source object in your update; do not patch the action.
