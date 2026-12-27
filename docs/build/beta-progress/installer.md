# Installer stream progress

Branch `claude/beta-installer`. The runbook is `docs/platform/INSTALLATION.md`.

## Done

1. **Worker readiness.** Production writes `ZENITH_WORKER_RECONCILE_SCHEDULE_MODE=provision`. A one-shot
   `temporal-provision` service confirms the namespace and registers `ZenithScheduleOwner`, idempotently.
2. **Temporal credentials.** Exactly one of an API key or CA plus client certificate and key, always over TLS, using the env
   names in `src/lib/workflows/config.ts`. `temporalNetwork` joins an existing Docker network. `temporalClientDirectory` mounts the
   per-service certificate directories of `deploy/temporal` in place, so a renewal needs only a restart.
3. **GitHub App secrets.** Optional `githubApp`, all or none. Each service gets its own copies: all three for the API, only the
   App key for workers. Kept through rotate, join, upgrade and rollback.
4. **Database certificate authority (added).** `databaseCaFile`. Supabase signs its database certificates with its own root,
   and `sslmode=verify-full` fails without it.
5. **`start`, `upgrade`, `rollback`.** Checks before any change, a kept previous release, automatic return, recovery of a killed
   run, refusal across irreversible migrations.
6. **`host-check`** and **`caddy snippet|apply|restore|remove`**.
7. **`readiness`** covers the API, worker, schema, running digests, origin, login redirect and callback.
8. **Switches.** `ZENITH_CLOUD_DISPATCH=off` and `ZENITH_AGENT_CONTROL=0` are written explicitly; the opposite is a deliberate input.
9. Complete example input, and the runbook.

## Proven locally, with real images

`scripts/deploy/proof/installation-proof.mjs`, in Docker on one amd64 machine. Real: the API, worker and migration images built
from the repository recipes, PostgreSQL 16 behind a TLS transaction pooler, PostgREST, the dedicated server of
`deploy/temporal`, Caddy in a container. An earlier run used one shared client certificate against a separate Temporal 1.32.0 server. Checked by hand as well: Caddy as a host binary, and that the migrator fails without the database CA.

- The dedicated server's five access and smoke checks pass with the installed worker; renewed certificates reach running containers.
- Install and start; both durable schedules created; readiness passes through the public origin.
- Rows, both volumes, keys, identity and schedules are the same after an upgrade, a failed upgrade, a rollback, an
  irreversible upgrade and a killed upgrade.
- An upgrade whose API exits returns to the previous digests by itself.
- An irreversible migration is refused, applied only when named, and then blocks rollback. One without a reviewed registry entry
  is refused even when named.
- The product's own GitHub readers work on the mounted files as uid 1001 and 10001; the running API accepts a signed webhook
  and refuses a wrong signature.
- Caddy apply, restore and remove keep the owner's bytes. The second site kept answering; Caddy resets a rare connection during
  any reload, and a plain `caddy reload` without the installer does the same.

Mocked or stood in: Supabase's DNS names and certificates, GitHub's API, and later releases (the same application with new
digests and test migrations). Both containers run with `ZENITH_CLOUD_DISPATCH=off`; no cloud
write was attempted, so this proof does not show one being refused.

## Only a live run can prove

Sign-in and OAuth with real Supabase Auth; Supabase's pooler and certificates; Temporal Cloud; a registered GitHub App and its
deliveries; public certificates; arm64; a host reboot; draining a worker that has running jobs.

## Requests

- `docs/platform/operations/GITHUB-APP-SETUP.md`, section 3, add: "On a host prepared by the installer, set `githubApp` in the
  private input instead; it places these files for you ([INSTALLATION.md](../INSTALLATION.md))."
- `docs/ops/ENV-INVENTORY.md`: run `node scripts/ops/env-inventory.mjs --write` after merging. Until then
  `tests/ops/env-inventory.test.ts` fails on this branch, because the installer names variables the file does not list yet.
- Run the default-stack acceptance lane once after merging. It calls `probeReadiness`, which now also checks `/api/readyz`, the
  login redirect and the callback. This stream did not run that lane.
- `docs/platform/operations/TEMPORAL-SERVER.md`, "Connect the API and the worker", add: "The installer does this for you: set
  `temporalNetwork` and `temporalClientDirectory` ([INSTALLATION.md](../INSTALLATION.md))."
- Temporal stream (`workers/**`): a starting worker sometimes exits once with category `reconcile-pollers`, because Temporal has not
  listed its pollers yet, and is healthy after Docker restarts it. Seen when joining a second worker. The installer tolerates two
  restarts; a longer wait in `awaitReconcilePollers` would avoid the exit.

## Open questions

- Should a database backup reference be verified against Supabase? Today it is recorded and reported as `verified: false`.
