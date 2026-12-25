# Temporal stream

Branch `claude/beta-temporal`. Runbook: [TEMPORAL-SERVER.md](../../platform/operations/TEMPORAL-SERVER.md).

## Done

- `deploy/temporal/`: server and PostgreSQL composition, `temporal.sh` (init, up, backup, restore, check), `certs.sh` (issue, CA
  replacement with overlap).
- `smokeWorkflow`, registered in the worker, with a recorded replay history.
- `scripts/ops/temporal-check.mjs`: the five checks. `scripts/ops/temporal-rehearsal.sh`: the whole proof on one machine.
- `.github/workflows/images.yml`: by hand, amd64 and arm64, publishes only when the owner enables it. Never triggered.

Decision: the server serves one namespace and has no per-certificate authorizer. The check fails if another namespace exists. A
holder of a valid client key could still create one, so certificates go to Zenith only.

From `deploy/execution-worker` (pull request 60) only the idea of pinning one commit and printing digests was reused. That
workflow runs on a branch push and pushes without a gate, an SBOM or amd64.

## Requests

1. **installer, `scripts/deploy/installation.mjs`:** production requires `ZENITH_TEMPORAL_API_KEY` and accepts no certificate
   settings, so it cannot use this server yet. Accept `ZENITH_TEMPORAL_TLS_CA_FILE`, `_CERT_FILE`, `_KEY_FILE` and `_SERVER_NAME`
   as an alternative to the API key.
2. **installer, `deploy/self-hosted/compose.yml`:** add the external network `zenith-temporal-clients` to `api` and
   `execution-worker`, and mount `clients/api` and `clients/worker` read-only at `/run/zenith-temporal`. Exact values are in the
   runbook, "Connect the API and the worker". Mount the directories, not the files, or a renewed certificate is not seen.
3. **orchestrator:** run `node scripts/ops/env-inventory.mjs --write`. `tests/ops/env-inventory.test.ts` fails on this branch until
   then: the operator scripts read new variables (`ZENITH_TEMPORAL_PRIVATE_DIR` and others).

Shared files touched: `.github/workflows/ci.yml` and `tests/ci/release-gates.test.ts` (one actionlint path each),
`scripts/ci/gate-manifest.mjs` with `tests/ci/{gate-manifest,platform-coverage,workflow-history-replay-manifest}.test.ts` (the smoke
replay and test file are now required cases), `tests/docs/operator-docs.test.ts` and the operations `README.md` (one entry each). `tests/beta/cloud-dispatch.test.ts` needed no
entry: the smoke start is in `scripts/ops`, outside the folders it guards.

## Proven here (local Docker, amd64, disposable data)

- `scripts/ops/temporal-rehearsal.sh` passed twice: five checks with the packaged worker's production entry point; an extra
  namespace noticed; a waiting job completed after a restart of server, database and worker; a waiting job completed after backup,
  volume deletion and restore; CA replacement with overlap, after which the old certificate was refused, without a server restart.
- API, worker (acceptance target) and migration images build for amd64. The build here swapped the base image for the same digest
  plus this sandbox's proxy certificate.
- The publish step of `images.yml` ran against a local registry with small stand-in images: exact digests kept, one index over both
  architectures, installer JSON printed, a changed archive refused. The workflow itself has never run.
- Docker and every Temporal process killed at once, then Docker started: both containers came back by themselves within seconds.
- The API and worker users can each read their own key, and the API user cannot read the worker's.
- `tests/ci/guest-file-write-gate.test.ts` has one failure in this sandbox. The base branch fails the same way here.

## Only a live run can prove

- arm64 at run time, the real host's reboot, and sustained load on the small host.
- The image workflow on GitHub: runner tools, package visibility and the registry sign-in.
- The API and worker started by the installer against this server (needs requests 1 and 2).
