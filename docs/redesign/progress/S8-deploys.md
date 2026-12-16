# S8 deploys — progress

Branch `claude/redesign-s8-deploys`. Foundation (F-shell, F-canvas) not merged yet: every screen below is at most
`built` until the integration branch is merged and the screen is compared under the real chrome.

| # | Screen | State(s) | Status | Real data wired | Stubs used | Gaps / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 08 | Deploys | 1 | todo | | | |
| 15 / 15b / 15c | Deployment in progress | 3 | todo | | | |
| 16 | Deployment result | 1 | todo | | | |
| 16b | Deployment stopped | 1 (+ cancelled) | todo | | | |
| 36 | Build failed | 2 | todo | | | |
| 38 | Restore a revision | 2 | todo | | | |
| 45 | Source activity | 2 | todo | | | |
| 50 | Deployment details | 3 | todo | | | |

## Shared requests

## Decisions taken (where the map left a choice)

## Verification

## Hand-off (save point, usage limit)
- Workers A (15/15b/15c/16/16b + compact rollback progress), C (08) and D (38 s1, 45 s1–2) were stopped mid-work; their files are committed as-is, unreviewed, not typechecked.
- A: `src/components/deploy/run/**` (useDeploymentRun, DeploySteps, LiveLog, LiveRevisionBar, outcome pieces), `src/lib/view/deploys-{narrate,run}.ts`, `deploys/[deploymentId]/{page,deployment-page,run-view,result-view,stopped-view,approval-view,controls}.tsx`.
- C: `deploys/{deploys-workspace,deployment-list,deployment-detail,status,impact-stats,revision-card,link-button}.tsx`, `src/lib/view/deploys-history.ts`.
- D: `deploys/restore/**`, `deploys/source/**` (+ `[deliveryId]/`), `revisions/dialogs.tsx`, `src/lib/view/deploys-{restore,source}.ts`.
- Tests in progress under `tests/redesign/deploys/`.
- Not started: worker B — 36 Build failed and 50 Deployment details (plug points marked `TODO(S8-B)` in the dispatcher).
- Next: review each worker's files, run typecheck/lint/tests, fix, then B; worker briefs in the lead's scratchpad (`s8-common.md`) are lost with the container — rules are in PLAN §7 and the playbook.
- Baseline `npm run typecheck` passed on the base commit 64d9e5c. State at this commit: unknown (may not typecheck).
