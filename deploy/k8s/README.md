# Kubernetes manifests (API, execution worker, platform migration)

| File | What | Image (CI publishes; pin by digest) |
| --- | --- | --- |
| `platform-migrate-job.yaml` | one-shot Job: brings schema `platform` to this release | `ghcr.io/godostroyer/zenith-platform-migrate` (`deploy/self-hosted/migrations.Dockerfile`) |
| `zenith-api.yaml` | web/API Deployment, `replicas: 2`, + PDB | `ghcr.io/godostroyer/zenith-api` (`Dockerfile`) |
| `zenith-execution-worker.yaml` | Temporal execution worker Deployment, `replicas: 2`, + PDB | `ghcr.io/godostroyer/zenith-execution-worker` (`docker/worker.Dockerfile --target production`) |
| `zenith-backup-cronjob.yaml` | encrypted platform-DB backups (owned separately; see [BACKUP-RESTORE](../../docs/hosted/BACKUP-RESTORE.md)) | `deploy/backup` |

The three release images are built and pushed by the image workflows on the `deploy/execution-worker`
branch (`.github/workflows/api-image.yml`, `worker-image.yml`): tagged `sha-<12 hex of the source commit>`,
**linux/arm64 only**, and each job's step summary prints the pushed reference as `image@sha256:<digest>`.
Deploy that digest, never the tag.

## Pin boundary (J11)

Every checked-in `image:` is the real repository name with an explicit **zero digest**
(`ghcr.io/godostroyer/<name>@sha256:000…0`). A syntactic `@sha256:` suffix is insufficient:
`scripts/deploy/pin-digests.mjs --check` rejects zero digests, `registry.invalid` and floating owned bases, and
`--todo` lists what is still unresolved. To pin a release, take the three digests from the workflow summaries and
run the resolver on a verifier (it re-reads the manifest digest from the registry and rewrites only the `image:`
fields, all-or-nothing):

```sh
ZENITH_RESOLVE_DEPLOY_PINS=1 node scripts/deploy/pin-digests.mjs --resolve --scope release \
  --image api=ghcr.io/godostroyer/zenith-api:sha-<12> \
  --image worker=ghcr.io/godostroyer/zenith-execution-worker:sha-<12> \
  --image migrate=ghcr.io/godostroyer/zenith-platform-migrate:sha-<12>
```

Then compare each rewritten digest with the workflow's step summary before applying. Do not apply these
manifests with zero digests: the pull fails, which is the point. Runtime/probe compatibility, schema upgrade,
rollback and tenant isolation remain real acceptance gates, not consequences of a pin rewrite
(`docs/build/production/verify/OPS-03.md`, `MAN-04.md`).

## Storage: the API is stateless here, and why `replicas: 2` is correct

The file store (`ZENITH_STORE=file`) and the hosted SQLite authority (`ZENITH_HOSTED_STORE=sqlite`) are
single-process: `src/lib/db/file-store.ts` rewrites one snapshot, `src/lib/data-lock.ts` is a pid file that cannot
see another pod, and `node:sqlite` is one file on one disk. Those modes must run exactly one process
(`docs/hosted/RUNBOOK-DEPLOY.md` §1) and are **not** what these manifests run.

`zenith-api.yaml` pins, in `env` (which overrides anything in the Secret):

| Variable | Value | Authority it selects |
| --- | --- | --- |
| `ZENITH_STORE` | `postgres` | product store over PostgREST with row-level optimistic concurrency (`src/lib/db/postgres-store.ts`) |
| `ZENITH_HOSTED_STORE` | `postgres` | hosted control authority in schema `hosted` over `SUPABASE_DB_URL` (`src/lib/hosted/config.ts`) |
| `ZENITH_PLATFORM_DB` | `postgres` | platform control store, schema `platform` (`src/lib/controlplane/db/open.ts`) |

With all three on Postgres no pod holds authoritative state, so the Deployment is a plain stateless rolling update.
What remains per pod, and why it is acceptable:

- `/data` is a **per-pod `emptyDir`**. Boot still writes its data-dir claim (`.zenith.lock`) there under the
  read-only root (`src/lib/server/boot.ts`); nothing authoritative is written to it. Without a writable `/data`
  boot fails with `EROFS` — that was the defect in the previous manifest.
- The in-process scheduler (`startCronScheduler`, `src/lib/server/cron.ts`) runs in every replica on Postgres; each
  pass takes the platform-DB lease in `src/lib/platform/critical-jobs.ts`, so two replicas do not double-run a pass.
- The edge and route rate limiters are per process: the effective ceiling is per-replica × replicas.
- Agent-control *reviewed writes* are refused on `ZENITH_STORE=postgres` (`src/lib/agent-access/control/runtime.ts`)
  — unchanged by replica count.

If you cannot provide Supabase (PostgREST + the `hosted` schema), do **not** scale this Deployment: run one
replica with `strategy: Recreate`, a `ReadWriteOnce` PVC at `/data` and `ZENITH_STORE=file` /
`ZENITH_HOSTED_STORE=sqlite` — or use `deploy/self-hosted` instead. Two pods on one file-store volume is a
silent data-loss event.

The worker keeps nothing authoritative on its `emptyDir` either: plan custody, leases and job state are in platform
Postgres and workflow state is in Temporal; it refuses to start on anything but a Postgres platform store.

## Order (every release)

1. **Migrate.** Delete the previous completed Job (templates are immutable), apply `platform-migrate-job.yaml`
   with the release's migrate digest, and wait:
   `kubectl -n zenith wait --for=condition=complete job -l app.kubernetes.io/component=platform-migrate --timeout=600s`.
   Migrations are expand-only and additive; a database *ahead* of the running build is accepted by both tiers.
2. **Worker.** Roll `zenith-execution-worker` to the new digest and wait for `kubectl rollout status`.
3. **API.** Roll `zenith-api` and wait for `kubectl rollout status`.

`scripts/ops/rolling-upgrade.mjs --topology k8s` performs exactly this sequence. The ordering is also enforced
from the other side: the API's readiness probe (`/api/readyz`) answers 503 `platform:schema_behind` while
migrations are pending, and the worker refuses to start on a behind schema, so a Deployment rolled too early
stalls on the old ReplicaSet (`maxUnavailable: 0`) instead of serving.

## Probes

| Workload | startup | readiness | liveness |
| --- | --- | --- | --- |
| API | `GET /api/healthz` | `GET /api/readyz` — boot ok, platform schema current, product store configured; 503 + fixed `reason` otherwise; never echoes hosts, URLs or messages | `GET /api/healthz` — process only, no boot/DB/auth |
| worker | exec → loopback `/readyz` (Temporal, store, policy, drivers, reconcile observation) | same | exec → loopback `/healthz` |

The worker's listener is loopback-only by design, so its probes `exec` Node inside the container rather than
using `httpGet` against the Pod IP (`tests/ops/k8s-worker-probe.test.ts`). Liveness never depends on Temporal or
the database: a dependency outage takes a pod out of rotation; it must not restart every replica at once.

**Prerequisite in the app:** `/api/healthz` and `/api/readyz` must be exempt from the session gate and the edge
rate limiter in `src/middleware.ts` (kubelet sends no cookie). Until that lands, a build with Supabase keys
answers 401 to both probes; demo-mode builds are unaffected.

## Secrets and resources

`zenith-api-env`, `zenith-worker-env`, `zenith-migration-env`: the `api.env`, `worker.env` and `migration.env`
produced by `scripts/deploy/installation.mjs` (`environmentsFor`). Nothing secret is in these files. Requests and
limits mirror `deploy/self-hosted/compose.yml` (API 2 CPU / 2 GiB, worker 2 CPU / 3 GiB, migrate 1 CPU / 1 GiB);
measure before tightening.
