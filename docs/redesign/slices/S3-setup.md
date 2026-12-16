# S3 — setup

Read [`README.md`](README.md) (the session playbook) and [`../PLAN.md`](../PLAN.md) first.

## Scope

Screens: **04 First service**, **04b Review first service**, **04c Deploy first service**, **04d First service live**, **04e First deployment stopped**, **33 Connect GitHub**, **34 Cloud accounts**, **46 Cloud connection health** (2 states).
Map: `map/setup-release.md` — sections 04–04e, 33, 34, 46.

## You own (exclusive)

- `src/app/(product)/p/[slug]/setup/**` (`/setup`, `/setup/review`, `/setup/deploy/[deploymentId]`, `/setup/github`)
- `src/app/(product)/p/[slug]/cloud-accounts/**`, `src/app/(product)/workspace/cloud-accounts/**`
- `src/lib/view/setup-*.ts`, `src/lib/client/setup-*.ts`
- Stub domains: `firstService`, `github`, `connections`
- `tests/redesign/setup/**` and any existing test that imports a file you own
- `docs/redesign/progress/S3-setup.md`

Everything else is read-only (playbook §3).

## Suggested split (at most four workers at a time, all Opus)

| Worker | Screens | Notes |
| --- | --- | --- |
| A | 04, 04b | Choice list (Import from GitHub / Add PostgreSQL / Connect Supabase / Use a Docker image) → adds to the draft through the existing actions; review card with real cost from the changeset; "Simulate changes" links to the `simulate` panel (S10), "View infrastructure plan" to `/p/[slug]/plan` (S4), "Explain" to the `gimbal` panel (S10). |
| B | 04c, 04d, 04e | One route, three states driven by the real deployment stream (`deployPhases`, the existing SSE events). "Retry deployment" → stub `deployments.retry` owned by S8 (read-only import). |
| C | 33, 34, 46 | GitHub: the real per-repository, admin-only connection flow presented as drawn; organisation-wide consent is a stub. Cloud accounts: Zenith-managed (sandbox, labelled), AWS (Preview), Google Cloud and Azure (Planned — not connectable). Connection health: real connection states (pending / verified / failed / revoked); "Session expired" → "Verification failed"; "Reconnect" on a stub. |

## Notes specific to this slice

- Old entry points (`/onboarding`, `/p/[slug]/repository`, `/platform/connections`) stay untouched (D16).
