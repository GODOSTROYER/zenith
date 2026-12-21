# Hosted control service — deployment runbook (G33)

Prepared 2026-09-07 by W11 against `ffb2753` on `zenith/hosted-r3`.

**Nothing in this runbook has been executed.** No hosted control service
exists. There is no host, no domain, no TLS certificate, no volume and no
backup. This document states the exact target topology so the gap is a
procurement and execution gap rather than a design gap, and so the register
row G33 has something specific to be measured against.

Every value the operator must supply is written `unknown`. Do not fill one in
by inference — a wrong host, region or domain here becomes a wrong claim in
[DATA-LIFECYCLE.md](DATA-LIFECYCLE.md) and in any customer conversation.

## 1. Target topology

The replica count is decided by which authorities the process uses, not by
preference. Two topologies are valid; nothing in between is.

| | **A. Single writer** (this section's diagram) | **B. Stateless web/API tier** |
| --- | --- | --- |
| Selectors | `ZENITH_STORE=file`, `ZENITH_HOSTED_STORE=sqlite` (the defaults) | `ZENITH_STORE=postgres`, `ZENITH_HOSTED_STORE=postgres`, `ZENITH_PLATFORM_DB=postgres` |
| Authorities | JSON snapshot + `control.sqlite` on one volume | Supabase Postgres (PostgREST `public.*`, `hosted.*` over `SUPABASE_DB_URL`) + platform Postgres (`platform.*`) |
| Instances | **exactly 1**, stop-then-start (`Recreate`), persistent volume at `/data` | **1..n**, rolling; `/data` is per-instance scratch |
| Manifests | root `docker-compose.yml` (`app` / `full` profiles) | `deploy/self-hosted` (one replica, `scripts/deploy/installation.mjs` sets all three), `deploy/k8s` (`replicas: 2`), Vercel (§7) |

Topology A is one process. That is not a simplification, it is the constraint
— verified in code, not configuration:

- `src/lib/db/file-store.ts` keeps the whole store in memory and rewrites it
  on save, and `src/lib/data-lock.ts` writes a pid file into the data
  directory. A second writer against the same directory silently destroys the
  first one's work, and across container boundaries the pid file cannot even
  detect it (its own `TODO(ceiling)`). See `docs/LIMITATIONS.md`.
- The Revision 3 control authority (`R3-01`) is a single SQLite file opened
  once per process with WAL and `synchronous=FULL`. WAL permits many readers
  and one writer **within one host**; it is not a network database.
- Without `ZENITH_PLATFORM_DB_URL` the platform store is PGlite under
  `<ZENITH_DATA>/platform-pg`, which "belongs to ONE process at a time"
  (`src/lib/controlplane/db/open.ts`).

So in topology A: **`replicas: 1`, always.** A rolling deploy that briefly
runs two containers against the same volume is a data-loss event; use a
stop-then-start deployment, accepting the downtime.

Topology B removes every per-process authority: the product store writes rows
with per-row version checks (a conflict is a 409, never an overwrite,
`src/lib/db/postgres-store.ts`), the hosted authority is the `hosted` schema,
and the in-process scheduler's passes take a platform-DB lease
(`src/lib/platform/critical-jobs.ts`), so two replicas do not double-run them.
What stays per process — the data-dir claim on a per-pod `emptyDir`, and the
rate limiters (the effective ceiling is per replica) — does not hold durable
state. `deploy/k8s/zenith-api.yaml` pins the three selectors in `env` so a
Secret cannot silently fall back to A; see `deploy/k8s/README.md`.

**Both topologies** need the same three companions, none of which is the web
process:

- the **platform migration** — a one-shot run of
  `ghcr.io/godostroyer/zenith-platform-migrate` (built from
  `deploy/self-hosted/migrations.Dockerfile`) that must complete before the
  API and worker roll. The application never runs DDL against Postgres: it
  refuses a behind schema (`assertPlatformSchemaCurrent`), and `/api/readyz`
  answers `503 platform:schema_behind` until the migration has run;
- the **execution worker** `ghcr.io/godostroyer/zenith-execution-worker`
  (`docker/worker.Dockerfile --target production`) — a long-running Temporal
  worker that refuses anything but a Postgres platform store;
- **Temporal** reachable over authenticated TLS (mTLS or an API key; the
  worker refuses plaintext under `NODE_ENV=production`).

Health endpoints for any orchestrator: `GET /api/healthz` (liveness — process
only, no boot/DB/auth) and `GET /api/readyz` (readiness — boot, platform schema
current, store usable; `503` with a fixed `reason`, never a host or message).
The worker exposes `/healthz` and `/readyz` on loopback port 9464 only.

```
                    ┌──────────────────────────────────────┐
  browser ──TLS──▶  │ reverse proxy (unknown product)      │
                    │  · control.<domain>                  │
                    │  · *.<app-domain>   (wildcard cert)  │
                    └───────────────┬──────────────────────┘
                                    │ Host header unchanged, no caching
                    ┌───────────────▼──────────────────────┐
                    │ one container, image built from this │
                    │ repo's Dockerfile                    │
                    │  node server.js   PORT=3400          │
                    │  Node >= 22.16 (R3-01)               │
                    └───────────────┬──────────────────────┘
                                    │
                    ┌───────────────▼──────────────────────┐
                    │ persistent volume at ZENITH_DATA     │
                    │  control.sqlite  (+ -wal, -shm)      │
                    │  apps/<appId>/{app.sqlite,test.sqlite}│
                    │  artifacts/sha256/<digest>/          │
                    │  backups/            (staging only)  │
                    │  state.json, revisions/, logs        │
                    └──────────────────────────────────────┘
                                    │ encrypted copies
                    ┌───────────────▼──────────────────────┐
                    │ off-host backup target (unknown)     │
                    │  + revocation ledger (R3-11)         │
                    └──────────────────────────────────────┘
```

| Component | Decision | Status |
| --- | --- | --- |
| Host / provider | unknown | Not selected. Topology A must not be a platform with an ephemeral filesystem; topology B may be (§7 for Vercel). |
| Region | unknown | Must be recorded in [DATA-LIFECYCLE.md](DATA-LIFECYCLE.md) once chosen. |
| Runtime | Node >= 22.16, image from this repo's `Dockerfile` (`node:22-alpine` base, non-root `zenith` user, `PORT=3400`, `ZENITH_DATA=/data`, `VOLUME /data`) | Image builds in CI. It has never been launched as an authenticated hosted service. |
| Instances | exactly 1 (topology A); 1..n (topology B) | A: enforced by the store's single-writer rule, not by configuration. B: see §1. |
| Volume | A: one persistent block/filesystem volume mounted at `/data`. B: none (per-instance scratch) | Size unknown. Must survive container replacement, not just restart. |
| Reverse proxy | unknown product | Requirements in §3. |
| Control DNS | unknown | |
| App DNS | wildcard `*.<app-domain>` | Not registered. |
| Backup target | unknown | `filesystem` on a *different* volume is the minimum; `s3` to an off-host bucket is the intent (`R3-11`). |

### Images and digest pinning

The image workflows on the `deploy/execution-worker` branch
(`.github/workflows/api-image.yml`, `worker-image.yml`) build one reviewed
commit and push, **linux/arm64 only**, tagged `sha-<12 hex>`:

| Image | Built from |
| --- | --- |
| `ghcr.io/godostroyer/zenith-api` | `Dockerfile` (with the `NEXT_PUBLIC_*` build arguments) |
| `ghcr.io/godostroyer/zenith-execution-worker` | `docker/worker.Dockerfile --target production` |
| `ghcr.io/godostroyer/zenith-platform-migrate` | `deploy/self-hosted/migrations.Dockerfile` |

Each job's step summary prints the pushed reference as `image@sha256:<digest>`.
**Deploy that digest, never the tag**, and deploy all three from the same
source commit:

- compose (root file, `full` profile): `ZENITH_API_IMAGE`, `ZENITH_WORKER_IMAGE`,
  `ZENITH_MIGRATE_IMAGE` = the `…@sha256:` references; unset, they build
  locally as `…:dev-local`;
- `deploy/self-hosted`: `ZENITH_API_IMAGE`, `ZENITH_WORKER_IMAGE`,
  `ZENITH_MIGRATION_IMAGE` (written by `scripts/deploy/installation.mjs`);
- `deploy/k8s`: the checked-in zero-digest placeholders are rewritten by
  `scripts/deploy/pin-digests.mjs --resolve --scope release` (see
  `deploy/k8s/README.md`); `--check` refuses zero digests.

`package.json` now declares `engines.node` `>=22.22.2 <23`, and every image
above pins `node:22.23.3` by tag and digest, so a deploy of these images meets
the Node floor (`sqlite.backup`, `busy_timeout`). npm only warns on `engines`
unless `engine-strict` is set, so on a host not built from these images the
floor is still a convention.

## 2. Environment

`ZENITH_*` variables are parsed in `src/lib/hosted/config.ts`; `ZENITH_*` in
`src/lib/env.ts`. Defaults are the local single-host profile, which is **not**
a deployment profile.

### Required for a hosted deployment

| Variable | Value | Why |
| --- | --- | --- |
| `ZENITH_HOSTED_MODE` | `1` | Turns on hosted admission: no claim-driven re-grant, fail-closed auth, gateway on. Without it the app is the local product. |
| `ZENITH_CONTROL_ORIGIN` | `https://<control host>` (unknown) | Where browsers reach the control app; exchange redirects return here. |
| `ZENITH_APP_DOMAIN` | `<app-domain>` (unknown) | Apps are served at `<slug>.<app-domain>`. Must be a *different* registrable name from the control host, so an app host can never receive a platform cookie. |
| `ZENITH_APP_SCHEME` | `https` | The `__Host-` app cookie requires Secure. `http` is only defensible for `*.localhost`. |
| `ZENITH_DATA` | `/data` | The persistent volume. Set explicitly in the Dockerfile; do not let a host `.env.local` override it. |
| `ZENITH_SECRET_KEY` | 32 bytes (unknown) | Existing secret store. Losing it makes stored values unreadable; there is no re-wrap command. |
| `ZENITH_BACKUP_KEY` | 32 bytes, base64 or hex (unknown) | AES-256-GCM key for backups. **Must differ from `ZENITH_SECRET_KEY`** (`R3-11`) so a host compromise that reads one does not decrypt the other. Store it somewhere the host cannot read. |
| `ZENITH_BACKUP_TARGET` | `filesystem` or `s3` | `none` means no backups and no revocation ledger; a hosted deployment with `none` cannot satisfy G22 or G23. |
| `ZENITH_BACKUP_DIR` *or* `ZENITH_BACKUP_S3_BUCKET` (+ `ZENITH_BACKUP_S3_REGION`, or `ZENITH_BACKUP_S3_ENDPOINT`) | unknown | Target location. A directory on the same volume is not off-host. The S3 region is required for AWS (it falls back to `AWS_REGION`, then `AWS_DEFAULT_REGION`; refused when none is set and no endpoint is named). |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | unknown | **Build arguments, not runtime variables.** Next inlines them at build time; passing them at run time leaves the browser in demo mode. Changing them is a rebuild. |
| `NEXT_PUBLIC_SITE_URL` | same as `ZENITH_CONTROL_ORIGIN` | Build argument. |
| `SUPABASE_SERVICE_ROLE_KEY` | unknown | Server-only. |

### Optional, capability-gating

Each of these turns a capability from *blocked* to *available*; absence is
reported with the missing variable named, never simulated. Full matrix in
[PROVIDERS.md](PROVIDERS.md).

`ZENITH_RUNTIME`, `ZENITH_BUILD_RUNNER`, `ZENITH_ARTIFACT_DIR`,
`ZENITH_CF_ACCOUNT_ID`, `ZENITH_CF_NAMESPACE`, `ZENITH_CF_API_TOKEN`,
`E2B_API_KEY`, `ZENITH_E2B_TEMPLATE`, `ZENITH_E2B_TEMPLATE_DIGEST`,
`ZENITH_E2B_TEMPLATE_ATTESTATION_PUBLIC_KEY`,
`ZENITH_POLICY_SHARED_SECRET`, `ZENITH_EVENTS_SALT`,
`ZENITH_SPEND_ENVELOPE_USD`, `ZENITH_FOUNDER_SUBJECTS`, `ZENITH_INVITE_FROM`,
`ZENITH_SMTP_URL`, `ZENITH_ALERT_FROM`.

For the E2B runner, `ZENITH_E2B_TEMPLATE` must be the provider-resolved bare
template ID (not a name, alias, or tag), and `ZENITH_E2B_TEMPLATE_DIGEST` must
match the `sha256:<64-hex>` value in the pre-baked image's
`/etc/zenith/template-attestation.json`. The attestation must also contain an
Ed25519 signature over `<templateId>\\n<digest>\\n`, verified with the trusted
`ZENITH_E2B_TEMPLATE_ATTESTATION_PUBLIC_KEY`. The runner verifies the provider
resolved ID and signature before any job source is uploaded.

`ZENITH_BUILD_RUNNER` defaults to `none`, which refuses every build and says
why. On a shared host, `recipe-local` runs the pinned recipe in a child
process **on the control host itself**; it is labelled *not a hostile-code
sandbox* and should not be chosen for a deployment that serves anyone but the
founder.

## 3. Reverse proxy requirements

The gateway resolves an app from the `Host` header
(`slugFromHost()` in `src/lib/hosted/config.ts`) and the middleware stamps
`x-zenith-gateway` on rewritten requests; a direct request without the stamp
is a 404. A proxy that rewrites or normalises `Host` breaks app resolution, and
one that lets a client set the stamp defeats the gateway.

| Requirement | Detail |
| --- | --- |
| TLS on the control host | Certificate for `<control host>`. |
| TLS on every app host | **Wildcard** certificate for `*.<app-domain>`, plus wildcard DNS. Per-app certificates would make publishing depend on certificate issuance. |
| `Host` passed unchanged | Both origins. Do not rewrite to an internal name. |
| `X-Forwarded-Proto` set | The app cookie is `Secure`; the app must know it is behind TLS. |
| Strip client-supplied gateway headers | The proxy must delete any inbound `x-zenith-gateway` header. It is the process's own stamp, not a client input. |
| No caching | Nothing on an app host may be cached by the proxy or a CDN: admission happens per request, and a cached private page served to a revoked user is exactly the failure G14 exists to prevent. The gateway sets `cache-control: private, no-store` on HTML and `private, max-age=300` on hashed assets; the proxy must not add a shared cache in front of it. |
| Body limit >= 1 MB | The application enforces a 1 MB body limit (`R3-12`). A proxy limit below that turns an application-level 413 with a message into an opaque proxy error. Publish uploads are larger — size them against the source-contract limit in `contracts/source-v1.ts`, `unknown` until the operator measures a real submission. |
| Request timeout | Longer than the 5-minute build timeout for publish endpoints, or publish appears to fail while the job continues. Exact value unknown. |
| WebSocket / SSE passthrough | Existing product streams (`/api/projects/:id/stream`, deploy logs) are SSE. |
| Client IP | Not currently used for admission. Do not add IP allowlisting expecting the app to see the real address. |

## 4. Fail-closed behaviour

The rule: **when the service cannot confirm that access is still permitted, it
denies.** Hosted mode has no degraded read-only mode and no cached "yes".

| Dependency unreachable | Behaviour | Where it is decided |
| --- | --- | --- |
| Supabase Auth | Grant-sensitive control endpoints (`launch`, `publish`, grant management, invite acceptance) verify identity with `auth.getUser()`, a live round trip. If it fails they answer `503` naming the identity service. They do **not** fall back to `getClaims()`, and they do not fall back to demo mode. | `R3-10`, `CONTRACTS-R3.md` |
| Supabase Auth, app hosts | An existing app session cookie is validated against the local authority, so an app host can keep serving an already-signed-in recipient during a brief Auth outage; a *new* sign-in cannot complete, because the exchange requires a verified control-side identity. This is a deliberate asymmetry and must be stated to customers rather than described as high availability. | `R3-09`, `R3-10` |
| Policy service (`ZENITH_POLICY_SHARED_SECRET`) | Unavailable → `503`, no admission. | `CONTRACTS-R3.md` |
| Control authority (SQLite) missing or corrupt | The process refuses to start rather than creating an empty database over existing data. An empty authority would read as "nobody has access", then as "the first caller becomes owner". | `R3-01`, `openAuthority()` |
| Backup target unreachable | Backups fail loudly and are recorded as failed. Revocations still commit locally; the revocation ledger append is retried. A revocation that cannot be written off-host must be surfaced, because restore reconciliation depends on it. | `R3-11` |
| Build runner unavailable | Publish fails with the missing variable named. No simulated success. | `R3-05` |
| Disk full | Unknown. SQLite write failures under a full volume have not been tested on this topology; `ATT-VERIFY-08` covers it and is `not started`. |

**Demo mode must be impossible in a hosted deployment.** Without Supabase keys
the existing app runs as one local admin user. `ZENITH_HOSTED_MODE=1` is what
forbids that; deploying with the flag unset and the keys missing would publish
an open service. Treat the flag as a release gate, not a preference.

## 5. Backups

Schedule, retention, key custody, restore and the drill for **both** the
platform Postgres backup (`deploy/backup`: the `backup` profile of the root
`docker-compose.yml`, `deploy/k8s/zenith-backup-cronjob.yaml`) and the hosted
SQLite authority are in [BACKUP-RESTORE.md](BACKUP-RESTORE.md). This table only
records what the hosted control authority's backup covers; it does not repeat
that document.

| Item | Value |
| --- | --- |
| What is backed up | `control.sqlite` via `sqlite.backup` (WAL-safe, online, under concurrent writes); per-app databases under `apps/`; the artifact store is content-addressed and can be re-uploaded, but is not reproducible without the source. |
| Encryption | AES-256-GCM under `ZENITH_BACKUP_KEY`. |
| Schedule | See [BACKUP-RESTORE.md](BACKUP-RESTORE.md). |
| Retention | See [BACKUP-RESTORE.md](BACKUP-RESTORE.md); the customer-facing statement belongs in [DATA-LIFECYCLE.md](DATA-LIFECYCLE.md). |
| Off-host | Required. A directory on the same volume protects against nothing that matters. |
| Revocation ledger | Appended to the same target on every grant revocation, so a restore of an older snapshot can be reconciled (`R3-11`, G23). |
| Key custody | See [BACKUP-RESTORE.md](BACKUP-RESTORE.md). The invariant stands: the backup key must be recoverable independently of the host and of `ZENITH_SECRET_KEY`; losing it makes every backup unreadable. |
| Verification | unknown. A backup that has never been restored is not a backup. |

## 6. Clean-host restore (outline)

`scripts/hosted/restore.ts` is being written by W8; this outline is the
procedure it must implement and the drill that must be recorded. **It has
never been run.** Treat every step as unvalidated.

1. **Authorise.** In-place restore over live data requires explicit operator
   approval (`ATT-OPS-09`, `blocked`). A clean-host restore into an empty data
   directory does not.
2. **Stop the service.** One writer per data directory; a restore into a live
   directory is a second writer.
3. **Recover the key.** `ZENITH_BACKUP_KEY` from its independent custody
   location. Verify it decrypts the chosen backup *before* touching the target
   host.
4. **Provision the host and volume.** Same image, same `ZENITH_DATA` mount.
5. **Restore.** Decrypt and place `control.sqlite` and the per-app databases;
   restore or re-upload the artifact store.
6. **Reconcile revocations.** Read the off-host revocation ledger for entries
   newer than the snapshot. Any grant the ledger shows revoked is revoked. Any
   grant the ledger cannot confirm is marked `needs_reapproval`, and the app
   stays closed to it until an owner re-approves (`R3-11`).
7. **Check before opening.** Row counts and content spot-checks per app,
   schema version compatibility with the active release, artifact digests
   recomputed over bytes, active-release pointer sane.
8. **Reopen deliberately.** Apps stay suspended until the checks above pass.
   Clearing sessions is not sufficient: a stale *grant* survives a cleared
   session.
9. **Record it.** One acceptance record per drill, using
   [evidence/acceptance-record-template.md](evidence/acceptance-record-template.md).

### Measured recovery targets

| Target | Proposed | Measured |
| --- | --- | --- |
| RPO | <= 24 hours | `unknown until drilled` |
| RTO | <= 4 hours | `unknown until drilled` |

Both numbers are the plan's proposals. Neither has been measured on any
topology, and a procedure does not establish either (`ATT-OPS-08`,
classification `experiment/target`). Do not quote them to a customer.

## 7. Vercel: the stateless web/API tier only

This section and row 2 of
[DEPLOYMENT-MATRIX.md](../production-hardening/DEPLOYMENT-MATRIX.md) say the
same thing; change them together. (They used to contradict each other: this
section said "not a valid host", the matrix said "Supported".) The statement,
from the code:

**Vercel can host the web/API tier of topology B (§1), and nothing else.**
Concretely, a Vercel deployment is valid only with:

- `ZENITH_STORE=postgres` + `NEXT_PUBLIC_SUPABASE_URL` /
  `SUPABASE_SERVICE_ROLE_KEY` (product store over PostgREST);
- `ZENITH_HOSTED_STORE=postgres` + `SUPABASE_DB_URL` (hosted authority in
  schema `hosted`; artifacts in the Supabase Storage bucket);
- the platform store on Postgres (`ZENITH_PLATFORM_DB_URL`, falling back to
  `SUPABASE_DB_URL`), **migrated before the deploy** by
  `ghcr.io/godostroyer/zenith-platform-migrate` — the app never runs DDL;
- `ZENITH_HOSTED_MODE=1` and the Supabase build arguments (§2);
- an external scheduler for the tick routes: `isServerless()` disables the
  engine ticker and the in-process scheduler (`src/lib/server/cron.ts`), so
  `.github/workflows/tick.yml` POSTs `/api/internal/tick/*` with `CRON_SECRET`
  every five minutes. `vercel.json`'s only cron is the daily
  `/api/internal/keepalive`.

Everything long-running runs **off** Vercel, on always-on hosts:

- the **execution worker** — a Temporal worker process with a drain window of
  minutes; a function cannot host it;
- **Temporal** — Temporal Cloud (`ZENITH_TEMPORAL_API_KEY`) or a self-hosted
  cluster with mTLS; the app is only a client;
- the platform **migration** (a release step) and the **backups**
  (`deploy/backup`).

**Not valid on Vercel**, because each instance has its own ephemeral `/tmp`
and the platform runs many instances by design:

- demo mode and `ZENITH_STORE=file` — the snapshot is per instance, and the
  data-dir claim is deliberately skipped on serverless
  (`src/lib/server/boot.ts`), so there is no single-writer check at all;
- `ZENITH_HOSTED_STORE=sqlite` — `control.sqlite` must be one file on one disk;
  WAL and `synchronous=FULL` guarantee nothing across ephemeral instances;
- the PGlite platform store (no platform URL set) — per-instance and
  single-process;
- agent-control reviewed writes, and the `docker` / `recipe-local` build
  runners.

No boot guard refuses these combinations yet
(DEPLOYMENT-MATRIX §4). `/api/readyz` reports `store:file_store_on_serverless`,
but Vercel does not gate traffic on a readiness endpoint, so the selectors
above are a release gate the operator checks, not a protection.

Everything about topology A in §1 — one process, one persistent volume,
stop-then-start — is unchanged and is why the A-mode objections still hold: a
platform whose filesystem is ephemeral or whose instance count is not exactly
one cannot host topology A, Vercel included.

**Unverified:** nothing in this section has been measured on Vercel —
instance freezing, cold-start readiness, function duration against the
5-minute build timeout, or `tick.yml` against a live origin. `vercel.json`
(`regions: ["bom1"]`) and `tick.yml`'s default origin
(`https://tryzenith.cloud`) describe a Vercel deployment; whether it runs with
the selectors above cannot be confirmed from this checkout.

## 8. What this runbook does not do

It does not deploy anything, provision anything, register a domain, request a
certificate, create a bucket or spend money. Every one of those needs explicit
approval (`ATT-HANDOFF-02`, `blocked`). It also does not prove that the
topology works: G33 stays `Unverified` until a real host runs this service,
serves an app on its own hostname, survives a restart with data intact and
completes the drill in §6 with a recorded result.
