# S9 — environments recovery

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **25 Create environment**, **26 Compare and promote**, **28 Incident details**, **29 Review recovery**, **51 Backups** (3 states), **52 Restore to a copy** (3 states), **53 Verify and reconnect** (4 states).
Maps: `map/project-views.md` — sections 25, 26 (24 is the environment popover, shipped by Wave 0); `map/deploy-recovery.md` — sections 28, 29, 51, 52, 53.

## You own (exclusive)

- `src/components/panels/{environment-create,environment-compare,incident,recovery,backups}/**`
- `src/lib/view/env-recovery-*.ts`, `src/lib/client/env-recovery-*.ts`
- Stub domains: `environments`, `promotions`, `incidents`, `recovery`, `backups`
- `tests/redesign/environments-recovery/**` and any existing test that imports a file you own
- `docs/redesign/progress/S9-environments-recovery.md`

Everything else is read-only (playbook §3).

## Suggested split (at most four workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 25 | Create environment through the real environment actions (`env.clone` / create). The service subset, reduced capacity and lifetime controls have no model → shown read-only (all services) or on stubs. Copying Production must not create a second production-class environment: pass the non-production class explicitly if the action allows it, otherwise stub and report. |
| B | 26 | Compare from the real revisions of the two environments; promote the whole revision with the real `deploy.promote`; the per-change checkboxes are read-only (all selected); replace "service sizes stay as they are" with "Data, secrets and domains stay as they are." |
| C | 28, 29 | Incident from real alert events where they exist; chart on example data; "Gimbal's assessment" opens the `gimbal` panel (S10). Recovery options: scale (real `ops.scaleService` through plan → cost is real), restart (the existing simulated action, one honest result), restore revision (real rollback). |
| D | 51, 52, 53 | The whole backups flow on stubs: list, schedule, back up now, restore to a copy, verify, switch over. The product has no backups or restore for project databases (`LIMITATIONS.md`), so every screen states that plainly through the stub label, write steps end in the shared notice, and nothing implies a backup exists. The manifest's real backup policy (`none | daily | hourly`) is shown where present. |

## Notes specific to this slice

- These are canvas panels: the canvas keeps the relevant node selected while your panel is open (the panel host does this from `service` / `resource` params).
