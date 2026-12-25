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
- With `ZENITH_CLOUD_DISPATCH=off`, the API and the worker each hold a waiting deployment start and send nothing, and do not hold a
  removal. The same image with only the switch set to `on` no longer holds it. The starts are fixture records without a real
  approval, driven through each service's recovery relay; nobody signed in and pressed Deploy.
- The installation comes back with `start` after the Temporal server and its network are taken down and recreated.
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
digests and test migrations).

## Only a live run can prove

Sign-in and OAuth with real Supabase Auth; Supabase's pooler and certificates; Temporal Cloud; a registered GitHub App and its
deliveries; public certificates; arm64; a host reboot; draining a worker that has running jobs.

## Requests

None open. The orchestrator merged the earlier ones: the GitHub App guide, the environment inventory and the longer poller wait.

## Decisions

- A database backup reference is recorded, not verified against Supabase, and reported as `verified: false`. Decided by the owner.
