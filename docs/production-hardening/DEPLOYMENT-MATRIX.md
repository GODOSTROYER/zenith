# Deployment matrix — what is supported, what is experimental, what is unproven

Evidence commit: `hardening/integration` @ `fe8feea` (src evidence gathered at `7302ac1`;
the two intervening commits touch only test fixtures).

Three columns of status are used and they mean different things:
- **Supported** — the topology is intended, the code enforces its preconditions, and
  acceptance evidence exists or is scheduled in `WORK-GRAPH.md`.
- **Experimental** — legal to configure, no acceptance evidence, must not be implied as
  production-ready anywhere.
- **Unsupported / must fail closed** — a durability or authorization invariant is violated;
  the boot path should refuse.

"Evidence available here" means: gatherable on this Windows machine with no provider
credentials. "Blocked" means it needs credentials or a provider account that is not present.

---

## 1. Local development

| Dimension | Value |
|---|---|
| Selectors | `ZENITH_STORE=file`, `ZENITH_HOSTED_STORE=sqlite`, `ZENITH_BUILD_RUNNER=none` or `recipe-local`/`docker` |
| Host | one long-lived process, one data directory |
| Status | **Supported** |
| Authorities | product = `FileStore`; hosted = embedded SQLite; artifacts = local dir; agent journal = SQLite under `${ZENITH_DATA}/agent-control/` |
| Single-writer guarantee | PID claim on the data dir (`src/lib/server/boot.ts:60`, `src/lib/data-lock.ts:58-95`) — a pid file, not a real lock (`data-lock.ts:14-17`) |
| Agent control | the **only** mode where it may be enabled (`src/lib/agent-access/control/runtime.ts:23,29`) |

**Measurable acceptance criteria**
1. `npm run typecheck` exit 0; `npm run lint` exit 0.
2. `npm test` (vitest, whole suite) — a single integrator run on Node 22; every failure
   classified environment vs product, no assertion weakened.
3. `npm run smoke` and `npm run gimbal:verify` exit 0.
4. `npm run hosted:acceptance` — publish/invite/launch/conflict/revoke/backup/restore/
   post-restore-denial checks pass.
5. **Crash durability, currently missing:** a child process killed after an acknowledged
   mutation and before the 50 ms coalescing window closes still has that mutation after
   restart — or file mode is explicitly labelled non-durable and refuses hosted mode.
   (Packet A2.)
6. Restart resumes from disk with no manual step.

**Evidence available here:** 1–4 and 5–6 are all local. Nothing in this row is blocked.
**Evidence currently missing:** 5 has no test at all. `src/lib/db/file-store.ts:12-17` states
the loss window in prose; there is no test that measures it.

---

## 2. Hosted production on Vercel — the stateless web/API tier only

This row and [RUNBOOK-DEPLOY.md §7](../hosted/RUNBOOK-DEPLOY.md#7-vercel-the-stateless-webapi-tier-only)
make the same statement; change them together. Vercel hosts **only** the web/API tier, and only with every
authority on Postgres. The execution worker, Temporal, the platform migration and backups run on always-on
hosts off Vercel. Demo mode, the file store, the hosted SQLite authority and the PGlite platform store are
**not valid** on Vercel (row 4).

| Dimension | Value |
|---|---|
| Selectors | `ZENITH_STORE=postgres`, `ZENITH_HOSTED_STORE=postgres`, `ZENITH_HOSTED_MODE=1`, platform store on Postgres (`ZENITH_PLATFORM_DB_URL`, else `SUPABASE_DB_URL`) |
| Host | Vercel serverless (`vercel.json`, `regions: ["bom1"]`) for the web/API tier only; `isServerless()` true (`src/lib/serverless.ts:19`) |
| Platform store | `platform.*` on Postgres; migrated **before** each deploy by `ghcr.io/godostroyer/zenith-platform-migrate` (the app only checks, `assertPlatformSchemaCurrent`, and never runs DDL). The PGlite default is per instance and invalid here |
| Execution | **off Vercel**: the execution worker (`ghcr.io/godostroyer/zenith-execution-worker`) on an always-on host, and Temporal Cloud (`ZENITH_TEMPORAL_API_KEY`) or a self-hosted cluster over mTLS; the Vercel app is only a Temporal client |
| Product store | PostgREST as the service role, `public.*` (19 tables), migration `0001` |
| Hosted authority | `hosted.*` over a direct pooled Postgres connection (Supavisor transaction mode, port 6543), migrations `0002`–`0005` (`docs/HOSTED-POSTGRES.md`) |
| Agent authority | `agent.*` over the **same** pooled client (`pgAuthorityClient()` is a singleton, so the connection budget is unchanged), migrations `0006`–`0007` (`docs/HOSTED-POSTGRES.md` §9). Not exposed to PostgREST |
| Artifacts | Supabase Storage bucket `zenith-artifacts` (`src/lib/hosted/artifacts/storage-store.ts`) |
| Scheduling | GitHub Actions `tick.yml`, `*/5 * * * *`, POSTs `engine`/`alerts`/`outbox`/`jobs` to `/api/internal/tick/*` with a constant-time bearer; plus `vercel.json` keepalive cron at 06:00 |
| Agent control | **available, opt-in** — `ZENITH_AGENT_CONTROL=1` plus a reachable `agent` schema at version 1; anything missing is `503 control_disabled` naming the fix. The two flag refusals are replaced in place by the capability probe (`docs/AGENT-CONTROL.md`, "Topology"), which is identical on a long-lived file host and **stricter** on serverless + file. Writes follow the scopes on the browser-approved credential; `ZENITH_AGENT_WRITES` is a file-store variable and is **not** set here |
| Agent link | `POST /api/agent/link/{start,token}` and the `/agent/link` approval screen. Needs `ZENITH_SECRET_KEY` (the link code's ciphertext) and `ZENITH_AGENT_ORIGIN=https://tryzenith.cloud`; without the key every link answers `503 link_unavailable` rather than storing a token in the clear (`docs/AGENT-LINK.md`) |
| Agent reconciliation | a fifth `tick.yml` curl to `/api/internal/tick/agent`, every five minutes: expired leases → `uncertain`, unreviewed proposals → `expired`, link codes swept, uploads deleted. Bounded and idempotent |
| Account deletion | **unavailable** — refused before any side effect (`src/app/api/account/route.ts:69-77`) |
| Status | **Supported target for the web/API tier only**, with the open correctness blocker below; nothing on Vercel has been measured |

**Open blockers that must close before this row can be called supported**
- **ARCH-1b (High).** React Server Components read the file store instead of Postgres
  (`src/lib/db/postgres-store.ts:277-285,309-311`; reproduces at
  `src/app/(product)/overview/page.tsx:32` and
  `src/app/preview/[deploymentId]/[serviceId]/page.tsx:40-52`). On Vercel the file store is a
  fresh per-instance `/tmp`, so `/overview` renders empty and every preview URL 404s.
  Packet A1.
- ~~**VER-3.** No CI lane exercises Postgres at all~~ — **closed.** `.github/workflows/ci.yml`
  now carries a `postgres` job with a real `postgres:16.15-alpine` service pinned by digest,
  `scripts/ci/apply-supabase-migrations.sh` applying `0001`–`0007`, and
  `scripts/ci/postgres-lane-report.mjs` failing a lane that produced zero passing tests. What
  the lane still cannot reach is listed by that script's own BLOCKED table, on the run's
  summary page, so an absent lane is visible rather than inferred from silence.

**Measurable acceptance criteria**
1. Migrations `0001`–`0005` applied; the boot schema check passes both the version **and** the
   name **and** the `app_invites_pending_email` index definition
   (`src/lib/hosted/authority/pg/index.ts:165-191`, `pg/repos/migrations.ts:45-82`).
2. `ZENITH_CONTRACT_POSTGRES=1` + `SUPABASE_DB_URL` set: `tests/db/contract/**` and
   `tests/hosted/authority/contract/**` run with a non-zero count and pass — including
   `tests/db/contract/alerts.test.ts:245-273` ("exactly one of two snapshots claims a pending
   row"), which is the repository's only real cross-instance assertion.
3. `/overview` and one preview URL render real data from Postgres with an empty `ZENITH_DATA`.
4. Tenant isolation: an object id from workspace A returns 404 for a member of workspace B on
   every id-resolving route (`inWorkspace`, `src/lib/db/store.ts:235-236`).
5. No blocking bridge on any awaited request path: `grep -rn restSync src/` reduces to the set
   in `FINDING-MATRIX.md` §6 and then to empty (packet A3). Event-loop lag measured under
   concurrent audit reads.
6. Every mutating request commits before the response leaves (`flushPendingAsync` awaited in
   `route()`); a 409 is returned on a version conflict, never a silent overwrite.
7. Outbox: a failed row is listable and re-drivable with the same idempotency key (packet F2).
8. Retention jobs run bounded and idempotent for sessions, exchanges, write ledger, audit,
   hosted events, outbox (packet F2).
9. Backup taken, restored to a clean target, `reopen` gate passes, post-restore revocations
   re-applied; measured RPO/RTO recorded.
10. Readiness endpoint reports, per authority: reachable, migration version, selector,
    serverless. **Partly met:** `GET /api/readyz` answers 503 with a fixed reason for a failed boot, an
    unreachable/behind/tampered platform schema, an unconfigured Postgres product store, or the file store on
    serverless (`store:file_store_on_serverless`); it does not yet probe the `hosted`/`agent` schemas. Vercel
    does not gate traffic on it.
11. Migrations `0006`–`0007` applied and verified by the queries in
    `docs/HOSTED-POSTGRES.md` §9.1 — the ledger by exact string, the ten named indexes,
    `service_role` USAGE, and row level security on every table in `agent`.
12. CI's `postgres` job reports a **non-zero** passing count for both
    `tests/agent-link/pg-contract.test.ts` and `tests/agent-control/pg-contract.test.ts`, and
    passes. Two independent connections race one claim; a stale fence and a moved authority
    digest each write zero rows; an expired lease reconciles to `uncertain` once and is never
    re-dispatched.
13. `npm run agent:acceptance` exit 0 and `npm run agent:browser` exit 0 — the journey and
    the consent screen, the second in a real browser, neither `continue-on-error`.

**Evidence available on this machine, no credentials:** 4 and 5 (static + unit), and the
readiness endpoint's shape once it exists. A local PostgreSQL container could satisfy 2 for the
**hosted authority** lanes (direct connection) — that is exactly what packet F1 builds.
**Blocked without credentials:** 1, 3, 6 end-to-end, 7 and 8 against real data, 9 against
Supabase, and anything measuring Vercel instance behaviour. The product-store contract lanes
speak PostgREST, so a bare Postgres container may not satisfy them; F1 must say so rather than
fake it.

**Truth-in-advertising conflict — resolved (2026-12-09).** `docs/hosted/RUNBOOK-DEPLOY.md` §7 used to be
titled "Vercel is not a valid host for this topology" while this row said "Supported". Both were half right:
the runbook's objections are about the single-writer topology (file store + `control.sqlite` on one volume),
which Vercel can never host; this row's topology has no per-instance authority. Both documents now say:
Vercel hosts the stateless web/API tier with every authority on Postgres, and nothing else. `vercel.json`
needed no change (its only cron is the daily keepalive; the five-minute passes are `tick.yml`'s).

---

## 3. Supported hybrid — product Postgres + hosted SQLite, long-lived host

| Dimension | Value |
|---|---|
| Selectors | `ZENITH_STORE=postgres`, `ZENITH_HOSTED_STORE=sqlite` |
| Host | one long-lived process (**not** serverless) |
| Status | **Supported, documented** (`docs/HOSTED-POSTGRES.md`); the blanket mixed-mode refusal that PR #9 tried was correctly reverted |
| Background work | **in-process scheduler**, started by `boot()` — see below. No engine ticker, no boot catch-up |
| Caveat | no cross-authority atomicity is implied, and none exists |

**How deployments advance on this row.** Not the 250 ms ticker: `ensureEngine()`
(`src/lib/engine/engine.ts`) starts no ticker on Postgres, because a timer callback has no
snapshot and an unprimed `db()` refuses — a throw from `setInterval` is a process exit. `boot()`
returns before `engine.resumeInFlight()`, `replayOutbox()` and `startAlertEvaluator()` for the
same reason. What replaces both is `startCronScheduler()` (`src/lib/server/cron.ts`), which
`boot()` starts on exactly this row: an unref'd 20 s interval running the engine,
alerts and outbox passes, each through `inCronScopeIfWork()` (one-id queries first; an unfiltered
primed snapshot and an awaited write-back only when there is work), single-flight, and logging rather than throwing on failure.
`nudge()` also runs on this row now, closing the gap between passes for a person watching a
deploy. **An external scheduler against `/api/internal/tick/*` is therefore optional here, and
required on row 2.** Setting `CRON_SECRET` and pointing something at the tick routes as well is
safe — the passes are the same and the scheduler is single-flight per process — but two processes
are two schedulers, which is a reason to keep this row at one process until the fencing work in
ARCH-5 lands. Pinned by `tests/engine/postgres-scheduler.test.ts` and
`tests/engine/serverless-boot.test.ts`.

**Acceptance criteria:** as row 2 items 1–6 for the product half, plus the SQLite authority's
own acceptance (`npm run hosted:acceptance`) on a persistent disk, plus an explicit statement
in the runbook that a product-store write and a hosted-authority write are two commits, plus
one observed deployment reaching `succeeded` with **no** external scheduler running.
**Evidence here:** available for the scheduler's unit behaviour (fake timers, mocked seam).
**Blocked:** the product-store Postgres half, and the end-to-end deploy on a real host.

---

## 4. Unsupported — must fail closed

| Combination | Why | Current behaviour | Required |
|---|---|---|---|
| `ZENITH_HOSTED_STORE=sqlite` on serverless | the control authority's SQLite file and per-app files live on a per-instance ephemeral `/tmp`; acknowledged hosted state (grants, sessions, jobs, outbox) vanishes per instance — a direct durability-invariant violation | **No guard.** `assertHostedPreconditions()` (`src/lib/hosted/index.ts:42-63`) checks `SUPABASE_DB_URL` for the postgres case and Supabase keys + the Node floor for hosted mode, and never looks at `isServerless()`. `grep -rn "isServerless\|VERCEL" src/lib/hosted/` hits only `release/runner.ts:66`. | a boot refusal with a `Fix:` sentence (ADR D-11) |
| `ZENITH_STORE=file` on serverless | per-instance `/tmp` product state, and the PID claim is **deliberately skipped** (`src/lib/server/boot.ts:60`, `src/lib/serverless.ts:11-17`) so there is no single-writer claim at all | no boot guard; `GET /api/readyz` answers 503 `store:file_store_on_serverless`, which Vercel does not consult | a boot refusal |
| Agent-control reviewed writes with `ZENITH_STORE=postgres` | request-isolated snapshots are not protected by the process mutation gate; no coordinated transaction exists | **correctly refused** (`src/lib/agent-access/control/runtime.ts:29`) | keep. ADR D-8 lists the six proofs required to lift it |
| Agent control on serverless | control assumes a long-lived single-writer host | **correctly refused** (`runtime.ts:23`) | keep |
| Self-service account deletion with `ZENITH_STORE=postgres` | Supabase identity deletion and product-state deletion cannot commit together | **correctly refused before any side effect** (`src/app/api/account/route.ts:69-77`) | keep until a durable cross-authority workflow exists |

---

## 5. Experimental backends

| Backend | Selector | Status | What exists | What is missing / blocked |
|---|---|---|---|---|
| **Cloudflare / D1 runtime** | `ZENITH_RUNTIME=cloudflare` (`src/lib/hosted/config.ts:41`) + `ZENITH_CF_ACCOUNT_ID`, `_NAMESPACE`, `_PROBE_URL`, `_BROKER_MODULE` (`:66-77`), `ZENITH_CF_API_TOKEN` presence-only | **Experimental — zero acceptance evidence** | config validation and adapter code | no CI lane touches it (`grep -rn cloudflare .github/workflows/` → nothing); no live probe, no deploy, no teardown evidence. **Blocked** — no Cloudflare credentials. Do not imply support anywhere. |
| **E2B build runner** | `ZENITH_BUILD_RUNNER=e2b` + `E2B_API_KEY` + `ZENITH_E2B_TEMPLATE` + `_DIGEST` + `_ATTESTATION_PUBLIC_KEY` | **Hold — local policy implemented, live gate open** | bare-template-ID enforcement and tag/`latest` rejection (`config.ts:45-54`); signed Ed25519 attestation verified before upload and the provider-resolved ID re-checked (`runner-e2b.ts:161-193`); no job-time package install (`:238-255`); `allowInternetAccess: false` (`:67-72,83,213`), **asserted on the options the sandbox factory actually receives** (`tests/hosted/build/runners-isolated.test.ts:121-134,315-329`, via a recording factory — the older `async () => sandbox` discarded them); teardown in a `finally` on every path (`:302-309`); 23-case isolated suite | the digest is a **self-declared string inside the image**, never computed over image bytes, and says nothing about which packages the template holds or how they were resolved (`:244` compares four `package.json` version fields). Provider-side egress enforcement, VM reclamation, inter-job contamination, controller access: **blocked** without `E2B_API_KEY`. |
| **Docker build runner** | `ZENITH_BUILD_RUNNER=docker` | **Closest to supportable of the three runners** | strongest network/filesystem policy and it is **tested**: `--network none`, `--read-only`, `--tmpfs /tmp`, memory/cpu/pids caps, `/src:ro` (`runner-docker.ts:46-67`, asserted `tests/hosted/build/runners-isolated.test.ts:463-496`); the image reference is **immutable or the runner refuses** — `ZENITH_RECIPE_IMAGE` must be an image ID or a `name@sha256:` digest, there is no default and tags are rejected with the command that prints the digest (`resolveRecipeImage`, `runner-docker.ts:45-78`); the image's own install is frozen and script-free (`npm ci --ignore-scripts --omit=dev` from a committed lockfile, `docker/recipe/Dockerfile:36-37`, drift-checked by `tests/hosted/build/recipe-image.test.ts`) | the digest names the bytes, not their provenance: nothing here signs the image or proves who built it, and the operator sets `ZENITH_RECIPE_IMAGE` by hand on every host. Live docker-in-production evidence is still **blocked**. |
| **`recipe-local` runner** | `ZENITH_BUILD_RUNNER=recipe-local` | **Development only** | env allowlist and forbidden-prefix filtering (`runner-recipe-local.ts:31,38-54`), SIGKILL on timeout/cancel, bounded logs | **no network policy at all** — a child process with full host networking; its own boundary string says it is "not a hostile-code sandbox" (`:86-88`). Must refuse under `ZENITH_HOSTED_MODE=1` without an explicit acknowledgement. Note CI's `hosted` job runs with `ZENITH_BUILD_RUNNER=recipe-local`, which is correct for CI and must not be read as production endorsement. |
| **Hosted SQLite authority** | `ZENITH_HOSTED_STORE=sqlite` | **Supported on a long-lived host; unsupported on serverless** (row 4) | full repo parity with the Postgres backend — 15 repos each, real transactions (`authority/tx.ts:129-138`), leases, fencing tokens, single-flight indexes | `node:sqlite` is an experimental Node API on the minimum supported runtime (`docs/AGENT-CONTROL.md:30`); Node ≥22.16 is enforced only in hosted mode (`src/lib/hosted/index.ts:57-62`) |
| **File-mode agent control** | `ZENITH_AGENT_CONTROL=1` + `ZENITH_AGENT_WRITES=1`, file store, long-lived host | **The only supported agent-control topology** | durable SQLite journal with `UNIQUE(workspace, subject, request_key)` and payload-hash binding (`control/journal.ts:69,113-121`); durable SQLite rate limiter (`control/rate-limit.ts:15-41`); re-entrant mutation gate widened across grant/member/account paths | the process-local PID file is load-bearing for a durable table's correctness: `Journal.workerId` is per-instance (`journal.ts:47`) and `recover()` (`:213-221`) marks every foreign `running` row `uncertain`. No multi-OS-process test exists (`tests/agent-control-journal.test.ts:93-110` is two connections in one process). Packet B2. |

---

## 6. What can be gathered here, and what is blocked — one list

**Gatherable on this machine, no provider credentials:**
- typecheck, lint, the whole vitest suite, `smoke`, `gimbal:verify`, `test:contract`
  (SQLite rows only), `hosted:acceptance`, `hosted:browser` (needs a local Chromium).
- A crash-durability test for the file store (packet A2).
- A local PostgreSQL container for the **hosted authority** contract lanes, which use a direct
  connection (`src/lib/hosted/authority/pg/client.ts`).
- Every static/unit assertion in this document: tenant isolation, install-flag policy,
  workflow shape (`tests/ci/release-gates.test.ts`), CSS breakpoint rules, token resolution.
- `npm run hosted:backup-live-check` against LocalStack (`docker compose up -d localstack`),
  which exercises put/get byte-equality, listing, two ledger appends and an `If-Match` probe.

**Blocked without credentials — record as blocked, never simulate:**
- Anything against a real Supabase project: product-store PostgREST contract lanes, migration
  rehearsal for `0005`, hosted Postgres authority against Supavisor, Storage-bucket artifact
  round trips, alert-secret migration rehearsal, the Postgres half of
  `tests/scripts/migrate-hosted-to-postgres.test.ts`.
- Anything on Vercel: instance freezing behaviour, per-instance `/tmp`, cold-start readiness,
  the `tick.yml` schedule hitting a live origin.
- E2B: egress enforcement, teardown/VM reclamation, contamination, terms.
- Cloudflare/D1: everything.
- A live webhook SSRF probe against a real metadata endpoint (and it should not be attempted).
- A Supabase-backed backup/restore drill and therefore a measured RPO/RTO.
- Plugin publisher-key operations: key generation in real custody, a signed release, a trusted
  install, marketplace installation.
