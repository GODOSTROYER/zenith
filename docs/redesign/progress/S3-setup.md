# S3 setup — progress

Branch `claude/redesign-s3-setup`. Foundation (F-shell, F-canvas) not merged yet: screens are built inside the
old chrome; no screen is `verified` until the integration branch is merged and compared under the new chrome.

| # | Screen | State(s) | Status | Real data wired | Stubs used | Gaps / notes |
| --- | --- | --- | --- | --- | --- | --- |
| 04 | First service | 1 | todo | | | |
| 04b | Review first service | 1 | todo | | | |
| 04c | Deploy first service | 1 | todo | | | |
| 04d | First service live | 1 | todo | | | |
| 04e | First deployment stopped | 1 | todo | | | |
| 33 | Connect GitHub | 1 | todo | | | |
| 34 | Cloud accounts | 1 | todo | | | |
| 46 | Cloud connection health | 2 | todo | | | |

## Shared requests

## Decisions taken (where the map left a choice)

- **04e Retry deployment uses the real `deploy.apply`**, not the `deployments.retry` stub named in the brief. The
  draft is unchanged after a stopped first deployment, so `deploy.apply` re-snapshots it as revision N+1 — the map
  marks this EXISTS (§04e) and PLAN §5.3 says to wire real data where it exists. Visible difference: the retry
  reads "Revision 2", not "Attempt 2 of revision 1". Swap to `deployments.retry` once S8's stub is real if the
  attempt semantics are wanted.

## Verification

## Hand-off note (save point — usage limit, workers stopped mid-task)

- Status: all S3 screens are **in progress, unreviewed, untested**. None typechecked, linted or tested at this commit.
- Workers were stopped mid-work; files may be half-finished or not compile:
  - A (04, 04b): `setup/page.tsx`, `setup/first-service.tsx`, `setup/_parts/`, `setup/review/**`,
    `src/lib/view/setup-first-service.ts`, `src/lib/client/setup-first-service.ts`.
  - B (04c/d/e): `setup/deploy/[deploymentId]/**`, `src/lib/view/setup-deploy.ts`, `src/lib/client/setup-deploy.ts`.
  - C (33): `setup/github/**` (consent + choose-step), `src/lib/view/setup-github.ts`, `src/lib/client/setup-github.ts`.
  - D (34, 46): `p/[slug]/cloud-accounts/**` (`_components/`, `health/`), `workspace/cloud-accounts/**`,
    `src/lib/view/setup-connections.ts`.
- No tests yet under `tests/redesign/setup/`.
- Next: resume each worker area (brief: scratchpad `common-brief.md` is lost with the container — rebuild from
  `docs/redesign/slices/S3-setup.md` + map §04–46), run `node scripts/redesign/typecheck-paths.mjs` per area, write
  tests, visual compare vs reference frames, then full typecheck/lint/test, update the table above.
- Shared request to file: cloud-accounts components live in `p/[slug]/cloud-accounts/_components/` and are
  imported by `workspace/cloud-accounts/**`; should move to `src/components/cloud-accounts/` at integration.
