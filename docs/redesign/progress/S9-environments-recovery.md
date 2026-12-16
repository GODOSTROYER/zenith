# S9 environments-recovery — progress

Branch `claude/redesign-s9-environments-recovery`. Panels open by URL over the canvas (`/p/atlas?panel=…`).

| # | Screen | State(s) | Status | Real data wired | Stubs used | Gaps / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 25 | Create environment | 1 | todo | | | |
| 26 | Compare and promote | 1 | todo | | | |
| 28 | Incident details | 1 | todo | | | |
| 29 | Review recovery | 1 | todo | | | |
| 51 | Backups | 3 | todo | | | |
| 52 | Restore to a copy | 3 | todo | | | |
| 53 | Verify and reconnect | 4 | todo | | | |

## Shared requests

## Decisions taken (where the map left a choice)

## Verification

## Hand-off note (save point — usage limit; work stopped mid-flight)

- Done: progress file; dev setup verified (seed + dev server; placeholder panels render by URL).
- Common worker brief and screenshot helper lived in the session scratchpad (not in the repo); re-brief workers on resume.
- In progress (all unfinished, unreviewed, not typechecked — may not compile):
  - 25 `environment-create`: `index.tsx`, `create-form.tsx`, `src/lib/view/env-recovery-create.ts` (Copy Production = real `env.create` with class staging + production's connection/region/budget/approval copied; services/capacity read-only via stubs).
  - 26 `environment-compare`: `env-picker.tsx`, `use-revision-manifests.ts`, `src/lib/view/env-recovery-compare.ts` (whole-revision `deploy.promote`, checkboxes read-only; `index.tsx` still placeholder).
  - 28/29 `incident`, `recovery`: `incident/index.tsx`, `incident-chart.tsx`, `src/lib/view/env-recovery-{incident,options}.ts`, edits to `src/lib/stubs/incidents.ts` (`recovery/index.tsx` still placeholder).
  - 51–53 `backups`: only edits to `src/lib/stubs/backups.ts`; panel not started.
- Next: resume four workers (A 25, B 26, C 28/29, D 51–53), then review, tests under `tests/redesign/environments-recovery/`, typecheck/lint/test, visual compare after the foundation merge.
- Broken at this commit: possibly typecheck errors in the half-written files above; no tests yet.
