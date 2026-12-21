# Fix session: production infrastructure (prod-infra)

- **Branch:** `fix/prod-infra`, from master `06b9c0f`
- **Date:** 2026-12-09
- **Inputs:** `docs/audit/2026-12-09/prod-readiness-e2e.md` (branch `claude/audit-prod-readiness-e2e`) and `docs/audit/2026-12-09/deploy-modes-cost.md` (branch `audit/deploy-modes-cost`)
- **Scope:** migrations, backups, deploy assets, the env inventory, flaky tests, and the CI required-checks recommendation.

## 1. Migrations

All runner changes are in the runner. No migration SQL file was edited, so checksums are unchanged.

### Existing databases below v30 can now be upgraded

**Which migrations block.** I ran the contract gate against every baseline from 1 to 63. The historic migrations that block an upgrade are **4, 5, 11, 15, 28 and 30**. The audit named only 11/15/28/30.

**Registry entries.** All six are registered in `CONTRACT_MIGRATION_APPROVALS`:

- each entry carries the sha256 of the migration's exact SQL;
- each carries `approvalRef` `LEGACY_UPGRADE_APPROVAL_REF` (`src/lib/controlplane/db/compat.ts:75`).

**Two keys still apply.** Registration alone admits nothing. The operator must also name the versions in `ZENITH_ALLOW_CONTRACT_MIGRATIONS`, which states that the old release is drained. A new in-release contract migration is still refused, and a test covers that.

**Refusal message.** The refusal now ends with the complete `ZENITH_ALLOW_CONTRACT_MIGRATIONS=<list>` to set. The list comes from `requiredContractConfirmations()` (`compat.ts:290`) and is also in `details.required`.

**`--dry-run` baseline fixed.** `--dry-run` used to evaluate the gate against the static baseline (63), so it never warned. It now uses the same live-ledger baseline as apply (`contractGatePlan`, `src/lib/controlplane/db/migrator.ts:205`). It prints the exact list and exits 1 if anything would be refused.

**Documented path.** `docs/platform/operations/UPGRADING-LEGACY-DATABASES.md`, in this order: direct connection, drain, back up, `--status`, `--dry-run`, set the list, apply, verify. It is linked from `README.md`, `ROLLING-UPGRADES.md` and `DEPLOYING.md` in `docs/platform/operations/`.

### Concurrent migrators

**Advisory lock.** Each run holds a session advisory lock:

- key `MIGRATION_LOCK_KEY` (`migrator.ts:157`);
- held on a dedicated single connection (`openPostgresSessionLock`, `src/lib/controlplane/db/executor.ts:421`);
- bootstrap, status and the contract gate are computed only after the lock is acquired.

**Bounded wait.** Waiting uses try-lock polling, bounded by `ZENITH_MIGRATE_LOCK_TIMEOUT_MS` (default 300000). On timeout the run fails with `MigrationLockTimeoutError` and applies nothing.

**Pooler detection.** After acquiring, the runner checks that its own backend (`pg_backend_pid()`) holds the lock. If the URL is a transaction pooler, the run therefore refuses loudly instead of running unlocked. The migration step must use a direct or session-mode URL (documented in `DEPLOYING.md`).

**Existing guard kept.** The per-step `SHARE ROW EXCLUSIVE` ledger lock is still there. Stale `0014_platform_core.sql` references are corrected to `0026`.

### v61 de-duplication pre-flight

**Where it runs.** `src/lib/controlplane/db/preflight.ts` registers a per-version pre-flight. For v61 it runs inside the migration's own transaction (`migrator.ts:301`). It looks for duplicates on both new keys:

- `(workspace_id, operation_id, attempt_id)`;
- `(workspace_id, hold_seq)`.

**Which row survives.**

- A row referenced by grants or releases always survives.
- Otherwise the newest generation survives.
- Clashing `hold_seq` values are renumbered.
- A group with two or more referenced rows is refused as not repairable.

**Without the flag**, the pre-flight refuses with a report and the reviewed SQL for the operator to run.

**With `ZENITH_MIGRATE_PREFLIGHT_REPAIRS=61`**, the repair:

1. archives each changed row as JSON in `platform.migration_preflight_archive`;
2. disables only the `immutable_cleanup_hold` trigger, inside the transaction, and re-enables it afterwards.

**Dry run.** `migrate.ts --dry-run` reports the duplicates.

## 2. Backups

**Backup job (`deploy/backup/`).**

- **Image:** `postgres:17-alpine` pinned by digest, plus `age`; runs as non-root.
- **Encryption:** `backup.sh` pipes `pg_dump -Fc` straight into `age -r`, so plaintext never reaches disk.
- **Recipients:** the job refuses to run without a recipient, and refuses a private key passed as a recipient.
- **Output files:** each run writes the encrypted dump plus a sha256 sidecar and a JSON manifest, written atomically.
- **Retention:** `ZENITH_BACKUP_RETENTION_DAYS=14`, always keeping at least `ZENITH_BACKUP_KEEP_MIN=3`.
- **Offsite copy:** optional, to S3 via `ZENITH_BACKUP_S3_URI`.
- **Modes:** `loop` (compose) and `once` (k8s), with a health check.

**Restore (`restore.sh`).** It checks everything it can before touching the target database:

- verifies the sha256;
- refuses a wrong key;
- refuses a non-empty target without `--force`;
- refuses a target older than PostgreSQL 17. I added this check after reproducing the failure: a dump from `pg_dump` 17 fails on a 16 server with `transaction_timeout`.

The restore itself runs in a single transaction, then prints counts for the migration ledger and for each table.

**Schedule.**

- **k8s:** CronJob `deploy/k8s/zenith-backup-cronjob.yaml`, `*/10`, `concurrencyPolicy: Forbid`.
- **Compose:** the `backup` service in loop mode, every 600 s.

**Other backup paths.**

- **Platform recovery dump** (`src/lib/ops/recovery/backup.ts`, new `encryption.ts`): encrypted with `age` when a recipient is set. With `NODE_ENV=production` an unencrypted dump is refused unless `ZENITH_BACKUP_ALLOW_UNENCRYPTED=1`, and that override is recorded in the manifest.
- **Hosted backup** (`scripts/hosted/backup.ts`): it was already AES-GCM encrypted. The old TODO was only about scheduling; it now has a scheduler mode, `--every N`.

**RPO.** `deploy/slo/slo-definitions.json` (`rpo`) and `docs/hosted/BACKUP-RESTORE.md` now state what is implemented. Worst case is 10 min plus dump time plus upload time, so the 900 s target holds while dump plus upload stays under 5 min. It holds only with an offsite copy configured, and the `/data` file store and hosted SQLite are not covered.

**Restore drill.** `scripts/ops/backup-restore-drill.sh` runs against real Postgres 17 in Docker. It passed all 16 checks:

- the output is ciphertext only;
- retention pruning works;
- a damaged file, a wrong key and a non-empty target are all refused;
- all 125 tables match the source row for row.

Measured on this small drill database (0.55 MB dump): backup 1.0 s, restore 1.4 s.

## 3. Deploy assets

### Health endpoints

- `src/app/api/healthz/route.ts`: liveness. It does no boot, database or auth work.
- `src/app/api/readyz/route.ts` and `checks.ts`: readiness, with a 3 s limit per check. It checks that boot succeeded, that the platform schema is current when the platform store is Postgres, and that the product store is usable. A failure returns 503 with a fixed reason code and never includes error text.
- The `Dockerfile` HEALTHCHECK (lines 122-125) now uses `/api/healthz`.

### docker-compose.yml

- **Unchanged:** `localstack` and the `app` profile (`zenith`). The `zenith` healthcheck now uses `/api/healthz`.
- **New `full` profile:**
  - `dev-init` generates dev-only Temporal mTLS certificates and keys into a volume. No secrets are committed.
  - `platform-db` runs Postgres 17, the same major as Supabase production and the backup `pg_dump`.
  - `migrate` uses `${ZENITH_MIGRATE_IMAGE:-ghcr.io/godostroyer/zenith-platform-migrate:dev-local}`, with a fallback build from `deploy/self-hosted/migrations.Dockerfile`.
  - `temporal` and `temporal-setup` reuse `deploy/self-hosted/temporal-disposable.yaml`.
  - `execution-worker` uses `zenith-execution-worker`, with a fallback build; its healthcheck is the worker's `/readyz`.
  - `api` starts only after `migrate` and `temporal-setup` have completed successfully.
  - `backup` runs in the `full` and `backup` profiles.

### k8s manifests

- **Images:** real image names with placeholder digests, `ghcr.io/godostroyer/zenith-{api,execution-worker,platform-migrate,backup}@sha256:000…`. `scripts/deploy/pin-digests.mjs --check` still refuses to apply them unpinned.
- **API:** stateless. It forces `ZENITH_STORE`, `ZENITH_HOSTED_STORE` and `ZENITH_PLATFORM_DB` to `postgres`, and uses a per-pod emptyDir for `/data`, so `replicas: 2` is safe.
- **Probes and resources:**
  - API: startup and liveness probes on `/api/healthz`, readiness on `/api/readyz` (`zenith-api.yaml:40-45`).
  - Worker: a liveness probe added; its existing probes are kept.
  - Migrate Job: `activeDeadlineSeconds` added.
  - All three have resource requests and limits.
- **README:** `deploy/k8s/README.md` gives the release order (migrate, then worker, then API) and the storage story.
- **Rolling-upgrade script:** the migrate step of `scripts/ops/rolling-upgrade.mjs` (`manifestWithImage`) only matched the old `registry.invalid` name, so it would have thrown. It now matches the new name, and a test is added.

### Digest pinning

The migrate image is built by PR #60's `worker-image.yml`. It is published as `ghcr.io/godostroyer/zenith-platform-migrate:sha-<12>`, linux/arm64 only, and the workflow step summary reports its digest. Copy `image@sha256:…` into `ZENITH_MIGRATE_IMAGE` or the k8s Job (`docs/hosted/RUNBOOK-DEPLOY.md`, "Images and digest pinning"). `deploy/execution-worker` was not modified.

### Vercel docs reconciled

`docs/hosted/RUNBOOK-DEPLOY.md` §7 and `docs/production-hardening/DEPLOYMENT-MATRIX.md` (row 2, and the "resolved" note) now say the same thing.

- Vercel can host only the stateless web/API tier.
- That tier needs Postgres for all three stores, and the platform schema must be migrated beforehand.
- The worker, Temporal, migrations and backups run elsewhere.
- Demo mode, the file store, hosted SQLite and PGlite are not valid on Vercel.

### Validation run here

- `docker compose config -q`: passes for no profile, `app`, `full`, `backup`, and `full`+`backup`.
- `kubeconform -strict` (Kubernetes 1.31): 5 of 5 resources valid.
- **Real `docker compose --profile full --profile backup up`:**
  - **Healthy:** platform-db, temporal, execution-worker, api, backup, localstack.
  - **Exited 0:** dev-init, migrate (applied 1–63), temporal-setup.
  - **Probe checks:**
    - `/api/healthz` returned 200;
    - `/api/readyz` returned 200 `schema_current`;
    - with platform-db stopped, `/api/readyz` returned 503 `platform:platform_unreachable` while `/api/healthz` stayed 200.
  - **Worker:** its log shows it polling `temporal:7233` over TLS.
  - **Images:** third-party images came through `mirror.gcr.io` at the same digests, because Docker Hub returned 429. The proxy CA was passed as a build secret, kept outside the repo.

## 4. Env inventory

- `docs/ops/ENV-INVENTORY.md` is generated by `scripts/ops/env-inventory.mjs --write`.
  - The scanner finds 625 names; about 295 are read by a runtime process (web, worker, migrator, backup job, Go runner, edge).
  - For each variable the table gives: required in prod, default, secret, which process reads it, and notes.
  - It opens with a production minimum table per process.
- `tests/ops/env-inventory.test.ts` fails when a variable read by runtime code has no row in the table. It caught two new variables during this session.
- `.env.local.example` no longer claims every value is optional: that is true only for the local demo. It adds a commented "Production-required" block.
- GitHub App variables are listed as owned by fix session 3. `ZENITH_DEMO_MODE` is listed as owned by fix session 1 (decision D1); it is not read by code yet.

## 5. Flaky tests (root causes; nothing skipped, retried or given a longer timeout)

| Test | Root cause | Fix | Evidence |
|---|---|---|---|
| `tests/workers/reconcile-composition.test.ts` | `waitFor(…, 4_000)` started its deadline before the Temporal dispatch, so the 4 s budget covered workflow and activity dispatch, not the SQL lock wait. CI dispatch took over 4 s. | It now waits event-driven for the real sweep activity to start (`sweepOf`/`whileSweepRuns`, about lines 183-234). It then polls for the SQL waiter only while the activity runs, and fails at once if the activity finishes first. The schema-lock waits now wait on the blocker's promise. | Injected a 4.5 s dispatch delay. The original failed 3 tests with the exact CI messages; the fix passed 19/19. In the full gated lane (PG 16.15 plus Temporal CLI 1.9.1): **20/20** loop, **5/5** under 16 CPU burners. |
| `tests/workflows/critical-schedule.test.ts` | The port helper bound a port, released it, then asked for the next, so the same port could repeat. Temporal's own internal listen(0) could also take a just-released port. | `criticalFreePorts(count, exclude)` (lines 104-142) holds every port until the set is chosen, picks outside the kernel's ephemeral range, and excludes the frontend port on restart. | With a narrowed ephemeral range the original failed 4/4 runs and the fix passed 4/4. **20/20** loop, **5/5** under CPU load. |
| `tests/slo/slo.engine.test.ts` | The test took two readings at two different times on a shared database. The 5-minute windows slid between them, and other suites' rows aged out (`expected -1 to be >= 2`). | `dispatchLatencyWindows` (`src/lib/slo/store.ts:138-170`) reads the clock once, with an optional fixed `at`. The test takes both readings at one instant inside one REPEATABLE READ transaction, and asserts exact values on Postgres. | With an injected boundary the original failed with the exact CI message; the fix passed 54/54. **20/20** loop and **5/5** under load, on both PGlite and Postgres. |

## 6. CI: recommended required checks for master

Checked with `gh api` REST on 2026-12-09:

- master `06b9c0f7` (CI run 48273158970, Native packaged workers 48273159095), `af8de972` and `21b8f46b`, plus PR #88 head `f5626d9f`;
- every check below succeeded on all four commits;
- master is currently unprotected (`protected:false`).

Settings to apply:

- **Status checks:** require these, all from app `github-actions` (app id 15368). Pin the app, because `verify` also exists in `agent-control.yml`.
- **Up to date:** require branches to be up to date before merging.
- **Reviews:** require at least 1 approving review.
- **Bypass:** do not allow bypassing the above settings.

**`ci.yml`** (runs on push and pull_request):
`verify`, `verify-unit (1)`, `verify-unit (2)`, `verify-unit (3)`, `postgres`, `platform-postgres`, `hosted`, `agent`, `build`, `docker`, `policy`, `tofu`, `go`, `workflows`, `workflow-history-replay`, `operation-gates (reconciliation)`, `operation-gates (workflow-intents)`, `product-store-postgrest`, `generated`, `ledger`, `supply-chain`, `recovery`, `wave5-contract`, `adversarial`

**`packaged-workers.yml`** (runs on push and pull_request):
`packaged-worker (amd64, ubuntu-24.04)`, `packaged-worker (arm64, ubuntu-24.04-arm)`

**Do not require:**

- the self-hosted `drv1-*`, `drv2-*`, `j15-*` and `drivers-d4-*` jobs: their `if: github.event_name == 'push' && vars…` means they are always skipped on PRs;
- `windows-acl` and `linux-systemd` (`skipped-platforms.yml`): push only, never reported for fork PRs, so they would block those PRs forever;
- `agent-control.yml` `verify`: path-filtered;
- `tick`, Dependabot and Vercel Preview Comments.

Payload, which the user applies as admin:

```bash
gh api -X PUT repos/GODOSTROYER/zenith/branches/master/protection --input - <<'EOF'
{"required_status_checks":{"strict":true,"checks":[
 {"context":"verify","app_id":15368},{"context":"verify-unit (1)","app_id":15368},{"context":"verify-unit (2)","app_id":15368},{"context":"verify-unit (3)","app_id":15368},
 {"context":"postgres","app_id":15368},{"context":"platform-postgres","app_id":15368},{"context":"hosted","app_id":15368},{"context":"agent","app_id":15368},
 {"context":"build","app_id":15368},{"context":"docker","app_id":15368},{"context":"policy","app_id":15368},{"context":"tofu","app_id":15368},{"context":"go","app_id":15368},
 {"context":"workflows","app_id":15368},{"context":"workflow-history-replay","app_id":15368},{"context":"operation-gates (reconciliation)","app_id":15368},
 {"context":"operation-gates (workflow-intents)","app_id":15368},{"context":"product-store-postgrest","app_id":15368},{"context":"generated","app_id":15368},
 {"context":"ledger","app_id":15368},{"context":"supply-chain","app_id":15368},{"context":"recovery","app_id":15368},{"context":"wave5-contract","app_id":15368},
 {"context":"adversarial","app_id":15368},{"context":"packaged-worker (amd64, ubuntu-24.04)","app_id":15368},{"context":"packaged-worker (arm64, ubuntu-24.04-arm)","app_id":15368}]},
 "enforce_admins":true,"required_pull_request_reviews":{"required_approving_review_count":1},"restrictions":null}
EOF
```

No repository settings were changed by this session.

## Tests added

- `tests/controlplane/db/migrations-prod-infra/`, 4 files, 34 tests:
  - the gate at every baseline;
  - databases seeded at v10, 15, 29, 30 and 60, on PGlite and Postgres;
  - three concurrent in-process migrators and three concurrent `migrate.ts` child processes;
  - lock timeout;
  - v61 refuse, repair, not-repairable and dry-run.
- `tests/ops/backup/backup-job.test.ts` (14 tests) and `tests/ops/backup/platform-dump-encryption.test.ts` (9 tests).
- An encrypted backup-and-restore case in `tests/ops/recovery-rehearsal.test.ts`.
- `tests/api/healthz-readyz.test.ts` (14 tests).
- `tests/ops/env-inventory.test.ts` (10 tests).
- A migrate-image substitution case in `tests/ops/rolling-upgrade.test.ts`.
- The three de-flaked test files.

## Commands to verify

```bash
npm ci
NODE_OPTIONS=--max-old-space-size=6144 npx tsc --noEmit -p .          # clean
npx eslint $(git diff --name-only master -- '*.ts' '*.tsx' '*.mjs')   # clean
npx vitest run tests/ops tests/api/healthz-readyz.test.ts tests/controlplane tests/docs/operator-docs.test.ts \
  tests/security/deploy-pins.test.ts tests/ci/release-gates.test.ts tests/slo tests/hosted/backup tests/deploy
#   -> 1356 passed, 799 skipped, 3 failed: tests/deploy/default-stack-j4.test.ts, which fails identically on
#      master here ("default-stack:requires-unprivileged-host-user": this container runs as root).

# real Postgres lanes
docker run -d --name pg -e POSTGRES_PASSWORD=pw -p 55477:5432 postgres:16-alpine
ZENITH_TEST_PLATFORM_PG_URL=postgres://postgres:pw@127.0.0.1:55477/postgres \
  npx vitest run tests/controlplane/db/migrations-prod-infra/ tests/controlplane/migration-compat.test.ts   # 56/56

# backup drill (Docker)
bash scripts/ops/backup-restore-drill.sh            # DRILL PASSED (16 checks)

# compose
docker compose --profile full --profile backup config -q
docker compose --profile full up -d && curl -s localhost:3400/api/readyz

# flaky tests, 20x (gated lanes need their env; see each test's skip reason and scripts/ci/gate-manifest.mjs)
for i in $(seq 20); do npx vitest run tests/slo/slo.engine.test.ts || echo FAIL $i; done
```

## Screenshots

None. This area has no browser-facing UI change. The only new HTTP surfaces are the JSON probe endpoints `/api/healthz` and `/api/readyz`, which were verified with curl against the real compose stack (section 3).

## Still open

- **Probes on Supabase builds (fix session 1's files):** `src/middleware.ts` answers 401 to `/api/healthz` and `/api/readyz` on any build with Supabase keys. It also counts probes against the anonymous rate-limit bucket. The fix, right after the `isPlatformStaticPath` line and before `edgeAdmit`:
  ```ts
  if ((request.method === "GET" || request.method === "HEAD") && (request.nextUrl.pathname === "/api/healthz" || request.nextUrl.pathname === "/api/readyz")) return NextResponse.next({ request });
  ```
  The alternative is adding both paths to `isPublicPath` in `src/lib/supabase/env.ts`.
- **Offsite backup upload:** tested only with a fake `aws` command. The AWS CLI is in the image only with `--build-arg INSTALL_AWS_CLI=true`, and bucket lifecycle rules must prune offsite copies.
- **Backup image pinning:** `scripts/deploy/pin-digests.mjs` does not yet track the backup image or its Dockerfile. No release workflow builds `zenith-backup` yet.
- **Restore timing:** RTO was measured on a 0.55 MB drill database. Re-measure on a production-sized copy.
- **Not run on a real cluster or on Vercel:** the k8s manifests were checked by kubeconform only. The all-Postgres API (product store over PostgREST) was not run end to end; the compose API uses the file store.
- **No boot-time guard on serverless:** nothing yet refuses the file store or SQLite on a serverless host. `/api/readyz` reports it.
- **Transaction-pooler detection not tested live:** no Supavisor was available. The backend-ownership check is the safeguard.
- **Port race in other tests:** the same release-then-reuse helper is still in `tests/workflows/reconcile-schedule.test.ts:71` and `tests/workflows/support.ts:73` (`spawnDevServer`). Not changed here.
- **Setup text:** `scripts/setup.ts:74,77` still tells users every env value is optional.
- **Published images:** PR #60 builds linux/arm64 only; the local images built here were amd64.

## Credentials and user actions needed

- **Backup key:** generate the production age identity offline and keep at least two copies. Put only the `age1…` recipient into `ZENITH_BACKUP_AGE_RECIPIENTS`. If every copy is lost, no backup can be read.
- **Offsite bucket:** provide a bucket and credentials for `ZENITH_BACKUP_S3_URI`.
- **Branch protection:** apply it as repo admin (section 6).
- **Image digests:** merge PR #60, run its image workflows, and pin the reported digests into the k8s manifests and `ZENITH_*_IMAGE`.
- **Legacy database upgrade:** drain the old release before running the upgrade with the printed `ZENITH_ALLOW_CONTRACT_MIGRATIONS` list.

## Shared files touched

- **Migration runner:** `src/lib/controlplane/db/{migrator,compat,executor}.ts`, `src/lib/controlplane/db/preflight.ts` (new), `scripts/platform/migrate.ts`. No migration SQL changed, and `supabase/migrations/*` is untouched.
- **`.env.local.example`.**
- **Product code (small):** `src/lib/slo/store.ts` (optional `at` argument), `src/lib/ops/recovery/{backup,restore,process}.ts`, `scripts/ops/recovery.ts`, `scripts/hosted/backup.ts`, `scripts/ops/rolling-upgrade.mjs`.
- **Docs:** `docs/platform/operations/{README,DEPLOYING,ROLLING-UPGRADES}.md`, `docs/hosted/RUNBOOK-DEPLOY.md`, `docs/production-hardening/DEPLOYMENT-MATRIX.md`.
- **Tests:** `tests/docs/operator-docs.test.ts` (new snapshot pin), `tests/controlplane/migrations.test.ts`.
- **Not touched:** `next.config.ts`, `middleware.ts`, `package.json` and `package-lock.json`.
- **Commits:** all authored as Arnav Bule, with no AI attribution (D8).
