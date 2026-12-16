# S7 — service flows

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **12 Add service**, **39 Service setup** (2 states), **14 Review changes**, **21 Domains and networking**, **22 Connect a domain**, **23 Domain status**, **41 Custom domains** (2 states), **40 Health checks** (2 states).
Map: `map/canvas-panels.md` — sections 12, 39, 14, 21, 22, 23, 41, 40.

## You own (exclusive)

- `src/components/panels/{add-service,service-setup,review,domains,health-checks}/**`
- `src/lib/view/service-flows-*.ts`, `src/lib/client/service-flows-*.ts` (the client for the existing `/api/platform/v1/environments/:id/domains` endpoints goes here)
- Stub domains: `catalog`, `domains`, `healthChecks`, `resources`
- `tests/redesign/service-flows/**` and any existing test that imports a file you own
- `docs/redesign/progress/S7-service-flows.md`

Everything else is read-only (playbook §3).

## Suggested split (at most four workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 12, 39 | Catalogue overlay with category tabs and search. Items that map to real add-service / add-resource actions are live; items the model cannot create (MySQL, MongoDB, Persistent volume, Supabase…) are shown as drawn but end in the stub notice. Templates must not replace the draft (`project.applyBlueprint` does) → stub `catalog.mergeTemplate`. Setup panel → "Add to draft". |
| B | 14 | Review changes from the real changeset (`groupChangeItems`), hosting, estimate (real), Discard (client-side: write the deployed manifest back through `project.updateManifest` with `expectedHash`), Keep draft, Deploy → the real plan/approve/apply path with the Production typed confirmation or approval request inline (D9), then navigate to `/p/[slug]/deploys/[deploymentId]` (S8). "Simulate changes" → `simulate` panel (S10). |
| C | 21, 22, 23, 41 | One `domains` panel with four views. Wire the existing custom-domain backend (TXT ownership proof, per environment, admin-only, Zenith-managed environments only — present those constraints honestly); CNAME routing record, per-domain certificate status and probes on stubs; no wildcard option; root domain only with the ALIAS/ANAME note. |
| D | 40 | Health checks: the real `healthPath`; timing fields (expected status, interval, timeout, grace, failures) are not in the manifest → stubs showing the provider defaults (30 s / 3 failures) read-only; "Run test" on a stub. |

## Notes specific to this slice

- The `ProposedChangeChip` on the canvas (Wave 0) opens your `review` panel.
