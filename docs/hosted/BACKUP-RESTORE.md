# Backups and restore

This page covers what is backed up in a production deploy, how often, how it is
encrypted, how long copies are kept, and how to restore one. The restore drill
in the last section tests all of it against real PostgreSQL. Status as of
2026-12-09: the job, the restore script and the drill exist and have been run
locally in Docker. They have **not** yet run on a production topology.

## 1. What is backed up

| Data | Where it lives | Covered by | Schedule |
| --- | --- | --- | --- |
| Platform control store: operations, approvals, grants, leases, intents, effects, plan artifacts, source snapshots, key records (schema `platform`) | Postgres in `ZENITH_PLATFORM_DB_URL` (or `SUPABASE_DB_URL`) | `deploy/backup` job (`pg_dump` piped into `age`) | every 10 min |
| Agent access store (schema `agent`, if present) | same database | same job | every 10 min |
| Product store when `ZENITH_STORE=postgres` (schema `public`) | same database | same job | every 10 min |
| Hosted store when it is in Postgres (schema `hosted`) | same database | same job | every 10 min |
| Hosted SQLite authority (`control.sqlite`, per-app databases under `apps/`) | app host `/data` volume | `npm run hosted:backup` (AES-256-GCM under `ZENITH_BACKUP_KEY`) | operator-scheduled (`--every N`), see 1.1 |
| Product file store when `ZENITH_STORE=file` (`state.json`, logs, `revisions/`) | app host `/data` volume | `scripts/ops/recovery.ts backup --product-dir` with the process stopped | manual. **Not scheduled.** |
| Customer OpenTofu state | the customer's own bucket | not copied (Zenith keeps only pointers) | n/a |

By default the job dumps the schemas `platform agent public hosted`. It skips
any that do not exist. Set `ZENITH_BACKUP_SCHEMAS=all` to dump the whole
database. On Supabase, keep the default: the provider's own schemas (`auth`,
`storage`, ...) belong to Supabase.

### 1.1 Hosted authority and file store

The `/data` volume is single-writer, and the SQLite authority is
single-process. A sidecar that tars `/data` while the app runs could copy a torn
file. The `deploy/backup` image therefore does **not** touch `/data`.

- **Hosted authority.** Run
  `npx tsx scripts/hosted/backup.ts --every 600` on the app host, as a long-lived
  process. A host cron entry that runs it once also works. Each run uses
  SQLite's online backup and seals the result under `ZENITH_BACKUP_KEY`. It then
  writes the result to `ZENITH_BACKUP_TARGET` (`filesystem` or `s3`). A failed
  run is logged and retried at the next tick. A configuration refusal (missing
  key or target) exits non-zero.
  - Name clash: this script also reads `ZENITH_BACKUP_DIR`, as its filesystem
    target. Set that variable on the app container only for this purpose. The
    compose `backup` service sets its own `ZENITH_BACKUP_DIR=/backups`
    explicitly.
- **File store.** This store is only used without Postgres. Back it up with
  `scripts/ops/recovery.ts backup --product-dir /data --quiesced` while the
  process is stopped. Nothing schedules this.

## 2. The scheduled job (`deploy/backup`)

| File | Purpose |
| --- | --- |
| `deploy/backup/Dockerfile` | `postgres:17-alpine` (digest-pinned) plus `age` and `bash`. Runs as non-root uid 10001. `ENTRYPOINT zenith-backup`, default `CMD ["loop"]`. |
| `deploy/backup/backup.sh` | Subcommands: `once`, `loop`, `health`, and `restore …` (passed to `restore.sh`). |
| `deploy/backup/restore.sh` | Verify, decrypt, refuse a non-empty target, `pg_restore`, then verification queries. |
| `deploy/backup/lib.sh` | Splits the URL into libpq variables (`PGHOST`, `PGPASSWORD`, …). The URL is never put in argv or logs. |
| `deploy/k8s/zenith-backup-cronjob.yaml` | Kubernetes CronJob `*/10 * * * *` with `concurrencyPolicy: Forbid`, `args: [once]` and a PVC. Non-root, read-only root filesystem, writable `/tmp` and `/backups`. |
| `docker-compose.yml` `backup` service | Uses `build: deploy/backup`. The image default is loop mode. |

### What a run does

1. Refuses to run (exit 2) unless at least one age **public** recipient is
   configured. It also refuses if the recipients variable or file contains an
   `AGE-SECRET-KEY-`.
2. Runs `pg_dump --format=custom --no-owner --schema …` and pipes the output
   straight into `age --encrypt -r … --output <name>.partial`. Plaintext never
   reaches the disk. A failure on either side of the pipe exits 1 and removes
   the partial file.
3. Writes `<name>.sha256` (`sha256sum` format, for the ciphertext) and
   `<name>.manifest.json`. The manifest holds file, bytes, sha256, the age and
   pg_dump versions, schemas, source `host:port/db`, server version and
   schema version. It never holds a user or password. The files are renamed
   into place in this order: sidecars first, the dump last. A complete
   `.dump.age` therefore always has its checksum and manifest.
4. Applies retention (section 4).
5. Uploads offsite when `ZENITH_BACKUP_S3_URI` is set (section 5).
6. Touches `/backups/.last-success`. `zenith-backup health`, the image's
   `HEALTHCHECK`, fails once this file is older than 2 × interval + 10 min.

File names: `zenith-platform-<YYYYMMDDTHHMMSSZ>.dump.age` plus the `.sha256` and
`.manifest.json` sidecars.

### Environment

| Variable | Default | Notes |
| --- | --- | --- |
| `ZENITH_PLATFORM_DB_URL` | — | A **direct** or session-mode URL. A transaction pooler cannot run `pg_dump`. |
| `SUPABASE_DB_URL` | — | Fallback, used only when `ZENITH_PLATFORM_DB_URL` is unset. This is the same precedence as `platformDbConfigFromEnv`. |
| `ZENITH_BACKUP_AGE_RECIPIENTS` | — | `age1…` public keys, comma- or space-separated. |
| `ZENITH_BACKUP_AGE_RECIPIENTS_FILE` | — | File in age `-R` format. It may also hold `ssh-ed25519` and `ssh-rsa` keys. |
| `ZENITH_BACKUP_DIR` | `/backups` | |
| `ZENITH_BACKUP_INTERVAL_SECONDS` | `600` | Loop mode only. Minimum 60. |
| `ZENITH_BACKUP_RETENTION_DAYS` | `14` | |
| `ZENITH_BACKUP_KEEP_MIN` | `3` | Minimum 1. |
| `ZENITH_BACKUP_SCHEMAS` | `platform agent public hosted` | `all` dumps the whole database. |
| `ZENITH_BACKUP_S3_URI` | — | `s3://bucket/prefix`. Needs an image built with `INSTALL_AWS_CLI=true`. |
| `ZENITH_BACKUP_S3_ENDPOINT` | — | For S3-compatible stores (R2, MinIO, …). |
| `ZENITH_BACKUP_MAX_AGE_SECONDS` | 2 × interval + 600 | Threshold for `health`. |
| `ZENITH_BACKUP_AGE_IDENTITY_FILE` | — | **Restore only.** The private identity. |
| `ZENITH_RESTORE_DB_URL` | — | **Restore only.** The target database. |

Exit codes: `0` ok, `1` the backup failed, `2` the configuration was refused,
`3` the local backup is OK but the offsite upload failed. In loop mode, a failed
run is logged and retried at the next tick. A configuration refusal stops the
service.

### PostgreSQL version

The image ships PostgreSQL 17 client tools, because Supabase production runs
major 17 (`supabase/config.toml`). `pg_dump` 17 can dump servers of major 17
and older. A `pg_restore` 17 archive must be restored into a PostgreSQL 17
server: it emits settings that PG16 rejects. If the platform database moves to
a newer major, rebuild with a matching `BASE_IMAGE`.

### Build

```sh
docker build -t zenith-backup deploy/backup
docker build -t zenith-backup --build-arg INSTALL_AWS_CLI=true deploy/backup   # adds the offsite upload
```

A digest-pinned `BASE_IMAGE` can be replaced with a mirror of the same digest.
Behind a TLS-intercepting proxy, pass the proxy's CA as
`--secret id=build_ca,src=ca.pem`. It is used only for `apk add` and is never
stored in a layer.

The CronJob's `image:` is a zero-digest placeholder, like the other manifests
in `deploy/k8s`. Push the image and substitute its digest before you apply the
CronJob. `scripts/deploy/pin-digests.mjs` does not track this image yet (its
`RELEASE_FILES` list is owned elsewhere).

## 3. Encryption and key custody

- The backup uses [age](https://age-encryption.org) public-key encryption. The
  database host, compose file and cluster hold **only the public recipient**.
  The job cannot decrypt its own output, and neither can anyone who compromises
  that host.
- **Generate the identity offline.** Use a machine that never runs Zenith:
  `age-keygen -o zenith-backup-identity.txt`. Its public line (`age1…`) is what
  goes into `ZENITH_BACKUP_AGE_RECIPIENTS`.
- **Store the identity in at least two places**, and keep both away from the
  database's provider and credentials. Examples: a password manager vault with
  restricted access, plus a sealed offline copy (a printed key or a hardware
  token). **Losing every copy makes every backup unreadable. There is no
  recovery path.**
- **Rotation.** Generate a new identity. Then set both recipients for one
  retention period (14 days), so that every retained backup can be opened with
  the new identity. Then drop the old recipient and archive the old identity
  until the last backup encrypted to it has been pruned everywhere, offsite
  included.
- Several recipients are allowed. For example: one operator key plus one
  break-glass key held by someone else. Any one of them can restore.
- The recovery runbook's own dump (`scripts/ops/recovery.ts backup`) uses the
  same variables. It writes `database.dump.age` when a recipient is set. With
  `NODE_ENV=production` it **refuses** to write a plaintext dump unless you set
  `ZENITH_BACKUP_ALLOW_UNENCRYPTED=1`, and that override is recorded in the
  manifest. Its restore reads `ZENITH_BACKUP_AGE_IDENTITY_FILE`.

**Owner action required:** create the production identity, record where its
copies are kept, and put only the recipient into the deployment's secrets.

## 4. Retention

- Every run prunes local backups older than `ZENITH_BACKUP_RETENTION_DAYS`
  (default 14 days, by file mtime). The `ZENITH_BACKUP_KEEP_MIN` newest
  (default 3) are **always** kept, however old they are. If the job has been
  failing for weeks, the last good backups survive.
- Sidecars are deleted together with their dump. Leftover `.partial` files and
  orphaned sidecars are removed once they are a day old. Files that do not
  match the naming pattern are never touched.
- At 10-minute intervals, 14 days is about 2,020 backups. Size the volume
  (`zenith-backups` PVC, 20 Gi by default) at roughly 1,350 × the compressed
  dump size. Alternatively, lower the retention and rely on the offsite copy.
- Offsite copies are **not** pruned by the job. Use bucket lifecycle rules to
  expire them, for example after 30 days with object versioning on. Object Lock
  or WORM storage protects the copies against a compromised writer.

## 5. Offsite copy

The PVC or compose volume sits next to the database's cluster or host. It does
not survive the loss of that site. When `ZENITH_BACKUP_S3_URI` is set, every
run uploads the ciphertext and both sidecars with `aws s3 cp`. Use
`ZENITH_BACKUP_S3_ENDPOINT` for non-AWS stores. Credentials come from the
standard `AWS_*` variables or a workload identity. Only ciphertext leaves the
host.

- Upload is **optional**, because the aws CLI adds roughly 100 MB to the image.
  Build with `--build-arg INSTALL_AWS_CLI=true` to enable it. If the URI is set
  and the image has no CLI, the run exits 3 and says the backup is not offsite.
- The upload path is covered by unit tests with a fake `aws`, including the
  exact arguments and the exit 3 on failure. It has **not** been run against a
  real bucket. Run one upload and one download-and-restore against the real
  bucket before you rely on it.

## 6. RPO and RTO

| | Value | Basis |
| --- | --- | --- |
| RPO (platform Postgres) | **≤ 10 min + dump time + upload time**, worst case | Schedule `*/10` (compose loop: 600 s). Dump and encryption took about 1 s locally on the drill database; in production, dump time scales with database size and upload time with size and link. This meets the SLO target of 900 s (`deploy/slo/slo-definitions.json`, `rpo`) as long as dump + upload stays under 5 minutes; the job's manifest records the dump duration (`durationSeconds`) so this can be checked; upload time is logged. Without offsite upload (`ZENITH_BACKUP_S3_URI`), the RPO for a lost site is unbounded. |
| RPO (hosted SQLite authority) | the `--every` interval you choose | Not covered by the SLO. |
| RTO (database restore) | **2.2–2.8 s** in the local drill (two runs) | Measured by `scripts/ops/backup-restore-drill.sh`, run on 2026-12-09 (section 8). The time covers container start, sha256, decrypt, `pg_restore` and verification, for a 0.55 MB encrypted dump (63 migrations, 125 tables, 5,000 seeded rows). This is **not** a production RTO. Re-measure on a production-sized copy. |

## 7. Restore procedure

1. **Stop the writers** (app and workers), or point them away from the target.
   A restore into a live database is a second writer.
2. **Fetch the backup.** Take the newest
   `zenith-platform-*.dump.age` together with its `.sha256` and
   `.manifest.json`. Get them from the volume, or from offsite with
   `aws s3 cp s3://…/<name>{,.sha256} .`.
3. **Bring the identity** from its offline custody onto the restore machine.
   Keep it in a file with mode 600. Delete it from that machine afterwards.
4. **Provision the target**: an empty PostgreSQL 17 database.
5. **Restore**:
   ```sh
   docker run --rm --network <net> \
     -v /path/to/backups:/backups:ro -v /path/to/identity.txt:/keys/identity.txt:ro \
     -e ZENITH_BACKUP_AGE_IDENTITY_FILE=/keys/identity.txt \
     -e ZENITH_RESTORE_DB_URL='postgres://…/zenith' \
     zenith-backup restore /backups/zenith-platform-<UTC>.dump.age   # or: restore latest
   ```
   Restore runs these steps in order:
   1. Verifies the sha256 against the sidecar and the manifest.
   2. Decrypts and lists the archive. A wrong identity is refused here, before
      the target is touched.
   3. Refuses if the target already has tables in the dumped schemas. Use
      `--force` to drop and replace them.
   4. Pipes `age -d` into `pg_restore --clean --if-exists --no-owner
      --single-transaction --exit-on-error`. Plaintext is never written to
      disk.
   5. Prints the `platform.schema_migrations` row count and max version, plus
      per-table row counts.
   6. Exits 0 only if every step succeeded.

   On a target that lacks the source's roles (for example a plain Postgres
   restoring a Supabase dump), add `--no-privileges`.
6. **Check** the printed `max_version`. It must match `observedBeforeDump` in
   the manifest, and the current build's migrations must be `>=` it. Run
   `npx tsx scripts/platform/migrate.ts --status` against the target.
7. **Reconcile before reopening.** The restored control plane is behind the
   lost one. For the epoch bump, the in-flight work list and the Temporal
   clean-up, follow `scripts/ops/recovery.ts` (PROD-OPS-04), or use its
   `restore` command. That command takes the runbook's own backup format, which
   can now also be age-encrypted.
8. **Point the app at the restored database** and record the drill or incident
   in an acceptance record.

## 8. Restore drill

```sh
scripts/ops/backup-restore-drill.sh
```

The drill needs `docker`, `npx` (with the repo installed) and `psql`. It runs
these steps, end to end:

1. Builds `deploy/backup`.
2. Starts a source and a target PostgreSQL 17 container.
3. Applies the **real** platform migrations to the source
   (`scripts/platform/migrate.ts --url`) and seeds a canary table.
4. Generates an age keypair.
5. Runs the job: it refuses without a recipient, then runs `once` twice (once
   through `SUPABASE_DB_URL`), then runs in loop mode with the health check and
   SIGTERM.
6. Checks that the output is ciphertext only: an age header, no `PGDMP` magic,
   no table names, no canary value and no password. It also checks that the
   sidecars and manifests agree.
7. Fabricates expired backups to test retention and keep-min.
8. Checks that restore refuses a damaged file and a wrong identity.
9. Restores into a fresh database, timed.
10. Checks that restore refuses the now non-empty target without `--force` and
    accepts it with `--force`.
11. Compares every table, source against restored, by row count plus the md5
    of the ordered rows.

Optional settings: `ZENITH_DRILL_PG_IMAGE`, `ZENITH_DRILL_BASE_IMAGE` (a
registry mirror), `ZENITH_DRILL_BUILD_CA` (CA behind a proxy),
`ZENITH_DRILL_IMAGE` (skip the build) and `ZENITH_DRILL_KEEP=1`.

Result on 2026-12-09, local Docker, Postgres 17.12, age 1.4.0:

```
  ok   source migrated: 63 migrations (max version 63), 125 tables, 5000 canary rows
  ok   refuses without a recipient (exit 2), writes nothing
  ok   two backups written (1.25 s wall clock for run 1, container start included); SUPABASE_DB_URL fallback works
  ok   loop mode wrote a backup, health passed (last successful backup 2 s ago), SIGTERM exit 0
  ok   ciphertext only: age header, no PGDMP magic, no table names, no canary, no password; sidecars and manifests agree
  ok   retention: 4 expired fakes and their sidecars pruned, in-window and newest kept, stale .partial removed
  ok   keep-min: with only 90-day-old backups, the 3 newest survive
  ok   damaged backup refused by its sha256 (exit 2)
  ok   wrong identity refused before the target is touched (exit 2)
  ok   restored into a fresh database in 2.18 s wall clock (container start, sha256, decrypt, pg_restore, verification)
  ok   non-empty target refused without --force (exit 2)
  ok   --force replaced the existing objects (drifted table back to 5000 rows)
  ok   row-for-row equal: 125 tables compared (4 non-empty), count + md5 of ordered rows
SUMMARY backups=5 backup_seconds=1.25 restore_seconds=2.18 tables=125 migrations=63 max_version=63
DRILL PASSED (16 checks)
```

Unit coverage that needs no Docker:

- `tests/ops/backup/backup-job.test.ts`: `backup.sh` and `restore.sh` with a
  fake `pg_dump`, `psql` and `aws`, and the real `age`.
- `tests/ops/backup/platform-dump-encryption.test.ts`: the runbook dump's
  encryption policy, capture and restore-side decryption.
- `tests/ops/recovery-rehearsal.test.ts`: an encrypted runbook backup restored
  on real Postgres. This test is gated on `ZENITH_TEST_PLATFORM_PG_URL`.

Run the drill after every change to `deploy/backup`. Run it at least quarterly
against a copy of production data, to re-measure RTO at real size.
