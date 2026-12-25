# The Temporal server dedicated to Zenith

Written against branch `claude/beta-temporal`, at `a497f91` (2026-12-25). Rehearsed on one machine, never on the beta host.
This page explains the server and how to operate it. To install everything in order, follow [INSTALLATION.md](../INSTALLATION.md);
it calls the commands below at the right step.

`deploy/temporal/` runs Temporal 1.32.0 on its own PostgreSQL 16 for one Zenith installation. Both images are pinned by a
digest that covers amd64 and arm64.

**One node, no high availability.** While the server, its database or the host is down, no workflow starts or advances; running
workflows wait and continue afterwards. If the disk is lost, everything since the last backup is lost.

## Who can use it

- No port is published. Clients must join the Docker network `zenith-temporal-clients`, which has no route out.
- Every connection needs a certificate issued by this server's private CA. That CA signs nothing else.
- The server holds one namespace, `zenith-beta`, plus Temporal's own `temporal-system`.

There is **no per-certificate authorizer**. Whoever holds a valid client key can do anything Temporal allows, including creating a
namespace. The server is therefore for Zenith alone: never issue a certificate to anything else. `temporal.sh check` fails when
any other namespace exists. `api`, `worker` and `operator` have separate keys so that each container reads only its own, not
because they have different rights.

A certificate cannot be revoked by itself. If a key leaks, replace the CA (below).

## Install

This is step 1 of [INSTALLATION.md](../INSTALLATION.md#prepare-temporal). Needs root, Docker with Compose 2.30 or newer, OpenSSL 3,
and about 1.3 GB of memory at the limits (about 200 MB when idle).

```sh
export ZENITH_TEMPORAL_PRIVATE_DIR=/etc/zenith/temporal   # absolute, outside the repository; set it for every command
deploy/temporal/temporal.sh init     # private directory, database password, certificates
deploy/temporal/temporal.sh up       # schema, server, namespace, search attribute; safe to repeat
systemctl enable docker              # the containers restart after a reboot only if Docker does
```

Run `temporal.sh check` after Zenith has started (step 5 there): before that no worker is polling, so the smoke job is `not run`.

Closed workflow history is kept for 7 days (`ZENITH_TEMPORAL_RETENTION`, 24h to 720h; run `up` after changing it). The number
of history shards (4) can never be changed for an existing database.

Copy `ca/ca.key` to encrypted offline storage and delete it from the host. Put it back only to issue certificates or replace the CA.

### Connect the API and the worker

The installer does this when the private input has `temporalNetwork` and `temporalClientDirectory`
([step 3](../INSTALLATION.md#3-write-the-private-input)). It fills in the mounts and the three file settings; you set the others.
The result:

| Setting | Value |
|---|---|
| Docker network | `zenith-temporal-clients` (external), beside their own network |
| Mount for `api` (uid 1001) | `$ZENITH_TEMPORAL_PRIVATE_DIR/clients/api` at `/run/zenith-temporal`, read-only, as a directory |
| Mount for `execution-worker` (uid 10001) | `$ZENITH_TEMPORAL_PRIVATE_DIR/clients/worker` at `/run/zenith-temporal`, read-only, as a directory |
| `ZENITH_TEMPORAL_ADDRESS` | `temporal:7233` |
| `ZENITH_TEMPORAL_NAMESPACE` | `zenith-beta` |
| `ZENITH_TEMPORAL_TLS` | `true` |
| `ZENITH_TEMPORAL_TLS_CA_FILE` | `/run/zenith-temporal/ca.crt` |
| `ZENITH_TEMPORAL_TLS_CERT_FILE` / `_KEY_FILE` | `/run/zenith-temporal/client.crt` / `client.key` |
| `ZENITH_TEMPORAL_TLS_SERVER_NAME` | `temporal` |

## The five checks

`temporal.sh check <worker image>` runs `scripts/ops/temporal-check.mjs` inside the private network and reports each check as
`passed`, `failed` or `not run`. Exit code: 0 all passed, 1 something failed, 2 something was not run.

1. **Valid client accepted.**
2. **Anonymous refused**, with TLS and without.
3. **Wrong certificate refused:** issued by a throwaway CA with the same name as the real one.
4. **Wrong namespace refused**, and no other namespace exists.
5. **Smoke job completed** by a real worker. `not run` when no worker is polling.

The smoke job (`smokeWorkflow`) echoes a random value. It reads and writes no store and no cloud, and runs while
`ZENITH_CLOUD_DISPATCH` is off. A refusal counts only if the same connection attempt succeeds with the valid certificate.

Run the checks after installing, upgrading, restoring or changing certificates.

## Backup

```sh
deploy/temporal/temporal.sh backup /var/backups/zenith-temporal
```

The server stops while both databases are dumped, normally for well under a minute, so that they match. Workflows wait and
continue. The command prints the new backup directory. Schedule it daily, copy it off the host and delete old copies; the script
does neither. Payloads in it are encrypted with Zenith's key, but workflow names, ids and times are not: store it encrypted.

The private directory is not in the backup. If it is lost, make a new one with `init` before restoring. All clients then need the
new certificates.

## Restore

A restored server is older than Zenith's own database: it can repeat steps that were already done after the backup.

1. Turn cloud changes off with an [upgrade file](../INSTALLATION.md#10-operate) if they are on, then stop the API and the worker
   (`zenith_compose "$ZENITH_DIR" stop`, and the same for each joined worker). `zenith_compose` is defined in step 10 there.
2. `temporal.sh down`, then remove or rename the old volume `zenith-temporal_postgres-data`. Restore refuses a volume that
   already holds Temporal data.
3. `temporal.sh restore <backup directory>`. It verifies checksums, server version and namespace before writing.
4. Before starting the worker, compare open workflows with Zenith's operations. Terminate each one whose operation is finished
   or unknown. [RECOVERY.md](RECOVERY.md) covers operations left without a workflow.
5. Run `node scripts/deploy/installation.mjs start "$ZENITH_DIR"`. A plain container start is not enough, because `down` removed the
   network they were attached to. Remove and join any joined worker again. Run the checks, then allow cloud changes again.

## Certificates

`certs.sh status` shows expiry. Certificates last 1 year and the CA 5 years. The server reads new files within a minute, without a
restart, and logs a warning 30 days before expiry. **The API and the worker read theirs only at start: restart both.**

Renew all four (put `ca/ca.key` back first, and remove it afterwards):

```sh
for name in server operator api worker; do deploy/temporal/certs.sh issue $name; done
zenith_compose "$ZENITH_DIR" restart execution-worker api      # and each joined worker's directory
node scripts/deploy/installation.mjs readiness "$ZENITH_DIR"
```

The old certificates stay valid until they expire. "Restart the API and the worker" below means the same restart and readiness check.

Replace the CA without an outage (yearly, or at once after a leak):

1. `certs.sh ca-begin`: old and new CA are both trusted. Wait a minute, restart the API and the worker.
2. `certs.sh ca-switch`: every certificate now comes from the new CA. Wait a minute, restart the API and the worker.
3. `temporal.sh check <worker image>`.
4. `certs.sh ca-finish`: the old CA, and every certificate from it, is refused within a minute. Run the checks again.

After a leak, do all four steps in one sitting: the leaked key works until step 4.

## Upgrade

Move one minor version at a time and read Temporal's release notes for each.

1. Rehearse with the new pins: `scripts/ops/temporal-rehearsal.sh`.
2. Take a backup. The schema cannot be downgraded; going back means restoring it with the old version.
3. Change the `server` and `admin-tools` pins in `deploy/temporal/compose.yml` together, to the same version, using digests that
   list amd64 and arm64.
4. `temporal.sh up` upgrades the schema and then replaces the server. Run the checks.

PostgreSQL minor versions: change the pin and run `up`. A new major version needs a backup and a restore into a new volume.

## Images

`.github/workflows/images.yml` builds the API, worker and migration images on native amd64 and arm64 runners, with an SBOM and
provenance. It starts only by hand. Without the owner's setup it publishes nothing.

To enable publishing, the owner creates the environment `images` with themselves as required reviewer, then sets the repository
variable `ZENITH_IMAGES_PUBLISH` to `enabled`. The run pushes a placeholder first and stops if anyone can read it without signing
in; make that package private and run again. The artifact `installer-images` then holds `images.json`, the `images` part of the
installer input. The provenance is asserted by the workflow and not signed. The host needs a token with `read:packages` to pull.

## What is proven

`scripts/ops/temporal-rehearsal.sh`, on one amd64 machine with disposable data: the five checks against a real worker, a waiting
job surviving a restart of server, database and worker, backup and restore into a new volume under a waiting job, and CA
replacement with overlap. The installer's proof adds a real installation on this server: renewal while installed, recreating the
server under a stopped installation, upgrade and rollback. Killing Docker and all processes was tried by hand; the server came back by itself. Not proven: arm64 at run time, a real host reboot, sustained load, and the image workflow on GitHub.
