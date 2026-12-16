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
