# Admission stream

## Done
- Admit and revoke one exact email: migration `0039`, `POST/GET /api/admin/waitlist/access`, **Invite by email** on `/admin`, `scripts/ops/admit-email.mjs`.
- `scripts/ops/supabase-verify.mjs` (read-only) and `scripts/ops/admission-check.mjs`.
- `docs/platform/operations/SUPABASE-BETA.md` (runbook) and the corrected operator step in `REVIEW-BRANCH-HANDOFF.md`.
- `0039` also removes the anonymous and signed-in roles' default table and sequence privileges in `public`.

## Proven locally
PostgreSQL 16 with stand-in Supabase roles and Supabase-like default privileges; the route with the file repository; the check
script against the real `route()`, admission gate and workspace routes over loopback. Sessions and the Auth user lookup are stubs.

## Only a live run can prove
`supabase db push` on the project, hook registration, provider sign-in and callbacks, the verifier against real Supabase roles,
MFA step-up for the operator, and `admission-check.mjs` with two real sessions.

## Requests
- Orchestrator: when merging other streams' Supabase migrations, keep `0039` last in `scripts/ci/apply-supabase-migrations.sh`
  and in the list at `tests/ci/platform-coverage.test.ts` (this branch changed `slice(-18)` to `slice(-19)`).
- Orchestrator: append `SUPABASE-BETA.md` index and source pin if the README or `tests/docs/operator-docs.test.ts` conflicts.

## Last local run
19 test files passed (the PostgreSQL contract file skipped without its variables, then run separately: 60 passed with the workspace-sharing contract); CI gate files 216 passed; `apply-supabase-migrations.sh` applied 34 migrations; path typecheck and eslint clean. The full suite was not run locally.

## Follow-up: first operator and runbook rehearsal
- A new operator (no workspace, no invitation) reaches `/account/mfa/enrol`, passes step-up and invites by email; no code change
  was needed (`tests/waitlist/operator-first-use.test.ts`, Supabase SDK stubbed).
- Rehearsed on a fresh local PostgreSQL 16 with stand-in roles: `supabase db push --db-url` (CLI), platform migrate and status,
  the hook function before and after `admit-email.mjs` (admit, repeat, revoke, re-admit), `supabase-verify.mjs` 7 passed, 1 not run.
  Not rehearsed: `supabase link`, dashboard steps, installer, a running dashboard, `admission-check.mjs` against it.
