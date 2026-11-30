# Zenith — Architecture

**Thesis.** Zenith is a bring-your-own-cloud deployment and operations platform
for small SaaS teams. One canonical application manifest — a typed graph of
services, resources, routes, and explained bindings — is the single source of
truth for every surface: the living System Map, the Source view, the REST API,
and the Navigator agent. Every mutation flows through one typed action
registry (plan → cost/risk preview → execute → audit → undo), which is also
what makes trustworthy agentic control possible. Every deploy is a changeset
with a readable plan, a visible cost delta, streamed durable execution, an
unmistakable activation moment, and a rollback point. No lock-in: the manifest,
real Terraform, and an operations README export at any time.

Alongside it, and in the same process, sits the **hosted-apps subsystem**
(`src/lib/hosted`): private apps served on `<slug>.<ZENITH_APP_DOMAIN>` from a
pinned build, behind a grant list that is the only authority on who may open
them. It keeps its own store and is mapped below.

> One page for "where does this live and what may it import?" —
> [docs/MODULE-MAP.md](MODULE-MAP.md). This file is the prose behind it.

```mermaid
flowchart LR
  subgraph Surfaces
    MAP[System Map]
    SRC[Source view]
    NAVI[Navigator agent]
    REST[REST + SSE API]
  end
  MAP --> ACT
  SRC --> ACT
  NAVI --> ACT
  REST --> ACT
  ACT[Typed Action Registry\nvalidate · plan · execute · undo · audit] --> DOM[Canonical Manifest\nRevisions · Changesets]
  DOM --> ENG[Deployment Engine\ndurable state machine + ticker]
  ENG --> PROV{Provider Adapters}
  PROV --> SBX[sandbox · Available\nfull simulated execution]
  PROV --> AWS[aws · Preview\nreal Terraform gen + export]
  PROV --> PLN[kubernetes / gcp / azure · Planned]
  ENG --> EVT[(events.jsonl)] --> SSE[SSE streams\nreplay + tail]
  ACT --> AUD[(audit.jsonl)] --> TL[Activity timeline]
  DOM --> COST[Cost model] --> PLAN[Plan drawer]
  DOM --> SECR[Security rules] --> FND[Findings + one-click fixes]
  subgraph Store [.data — JSON snapshot + JSONL logs + cold manifests]
    EVT
    AUD
    ST[(state.json\nhot: rewritten every save)]
    REV[(revisions/id.json\ncold: written once, read on demand)]
  end
  DOM --- ST
  DOM -.lazy.- REV
  ST --> CHG[change events] --> SSE
```

## Repository shape

`src/lib` is the server, listed below roughly in dependency order: the top of
the list is imported by almost everything and imports almost nothing, and the
bottom is the reverse. It is a gradient, not a strict layering — three pairs of
directories point at each other (`domain/graph` prices a diff with `cost`,
`providers/sandbox` uses `drift`'s expectation helper while `drift` takes only
`providers/types`, and `supabase/route` resolves a user through `auth/session`
while `auth` asks `supabase` whether it is configured). Every one of those
resolves cleanly at file granularity: **a static import cycle in `src/` is the
thing to avoid, and that is the invariant to preserve** — not a directory
hierarchy.

Three edges break it today, all of them the same shape — a `src/lib/hosted`
module carrying its own HTTP layer that reaches back into the request edge:
`hosted/access/http.ts` → `server/context`, `hosted/release/http.ts` →
`server/context`, and `hosted/release/http.ts` → `actions/core`. Neither
barrel re-exports its `http.ts`, so the fix is to move those two files out to
the server layer and nothing else moves. Two nearby edges are *not* cycles and
are fine: `actions/core.ts` → `hosted/config` (reading `hostedMode()`), and
`actions/defs/hosted.ts` → `hosted/config` + `server/context`. See
[docs/MODULE-MAP.md](MODULE-MAP.md), "Known violations".

One rule that does hold without exception: **`src/lib` and `src/components`
contain no imports from `@/app`.** Routes and screens depend on the library;
the library never depends on them.

```
src/lib/
  domain/       types.ts  graph.ts        the manifest, its zod schemas, id()/fnv1a()/hash32(),
                                          diffManifests. Pure. Imports nothing but zod.
  cost/         pricing.ts                estimate tables. Prices a manifest, never an account.
  format.ts                               fmtUsd / fmtDate / timeAgo / fmtDuration / cx. Presentation only.
  env.ts                                  every validated ZENITH_* variable, in one place.
  log.ts                                  one JSON object per line, request id via AsyncLocalStorage.
  data-lock.ts                            refuse a second process against one data directory.

  db/           types.ts                  the Store contract: Database, StoreChange, AuditFilter/Page.
                file-store.ts             the one implementation. state.json (hot) + JSONL logs +
                                          cold revision manifests.
                store.ts                  the façade. Picks an implementation (ZENITH_STORE) and
                                          re-exports it: db() / save() / q.* / onChange.
  secrets/      index.ts                  AES-256-GCM value store beside the snapshot. Never a route's business.
  drift/        index.ts                  pure: deployed manifest vs a provider's LiveState.
  security/     rules.ts                  findings derived from a manifest.
  logsim/       index.ts                  deterministic synthetic logs + health for sandbox envs.
  blueprints/   index.ts                  manifest factories.
  importers/    index.ts (barrel)         compose / dockerfile / terraform → manifest + ImportReport.
                types.ts                  shared vocabulary + the one slugify()/uniqueName().

  providers/    types.ts                  the adapter contract + registry (the documented import).
                sandbox/ localstack/ aws/ planned.ts    the four adapters.
  engine/       types.ts  engine.ts       durable deployment state machine + 250ms ticker.
  actions/      core.ts                   defineAction / runAction / roles / idempotency / audit.
                defs/ (barrel + 13)       the catalog. Importing a def registers it as a side effect.
  alerts/       index.ts channels.ts deliver.ts    rules, workspace channels, delivery with retry.
  navigator/    shared.ts                 client-safe vocabulary (the browser imports only this).
                planner.ts llm.ts run.ts server-actions.ts    deterministic planner + executor.

  auth/         session.ts                who is signed in. Identity only, never a permission.
  supabase/     env.ts client.ts server.ts route.ts middleware.ts admin.ts
                                          one entry point per Next context. Deliberately not barrelled.
  server/       boot.ts context.ts sse.ts route plumbing: ensureBoot, ApiError/route(), SSE.
  client/       api.ts alerts.ts secrets.ts hosted.ts   "use client" — the only way UI code
                                          talks to the API.

  hosted/       103 files, ~22% of src — the second product, in the same process.
                contracts/  (barrel)      types, zod schemas, error codes, host rules, the
                                          tracker and source contracts. Pure: no node:, no env,
                                          so the edge and the browser share it.
                config.ts                 every validated ZENITH_* variable, and appHostname().
                                          Secrets are presence-only, read at one call site each.
                digest.ts                 the one SHA-256 / treeDigest rule; identities cannot drift.
                edge.ts                   the host split run inside src/middleware.ts: an app host
                                          is rewritten to the gateway and never sees the platform
                                          session logic.
                authority/                the control authority — one control.sqlite, one
                                          connection, one tx() rule. Apps, grants, invitations,
                                          sessions, exchanges, jobs, releases, quotas, usage,
                                          revocations, backups and events live here and nowhere
                                          else. Commit before ACK; anything leaving the process
                                          is an outbox row in the same transaction.
                access/                   who may open an app: grants (the only authority), hashed
                                          single-use invitations, the 60s exchange code, the opaque
                                          app session, and the live getUser() check where a valid
                                          JWT is not enough.
                gateway/                  the app host's front door. Admission in contract order —
                                          host, app, state, quota, authority, reserved route,
                                          session, release — before a byte of artifact or a row of
                                          app data is touched.
                artifacts/                immutable, content-addressed build outputs, and the
                                          trusted re-hash a release must pass before it activates.
                source/                   the untrusted-input boundary: bounded tar reading, the
                                          supported-source contract, materialisation. Nothing
                                          submitted is executed or installed from.
                build/                    one pinned recipe, three boundaries (local child process,
                                          E2B, Docker). The only place a submission is compiled.
                release/                  apps, publish jobs, releases, rollback, suspension and the
                                          250ms job runner. A healthy app keeps serving until a
                                          candidate is built, stored, re-verified and probed.
                runtime/                  local (this process) and cloudflare (Workers for
                                          Platforms) behind one interface. ZENITH_CF_API_TOKEN is
                                          read on one line here and nowhere else in src/.
                data/                     the per-app customer data layer — the fixed broker's
                                          storage side, on SQLite or D1.
                quota/                    requests per app per UTC day, body limits, and the honest
                                          enforcement table. The count lives in SQLite, never in
                                          this process.
                usage/                    the usage ledger, the spending estimate, the 50/75/90%
                                          alerts and the build pause. Every dollar is an estimate
                                          and says so.
                events/                   activation and lifecycle events: subjects stored only as
                                          an HMAC, deduped per logical operation, and never able to
                                          break a request.
                health/                   real health and real logs for one app, attributed to the
                                          release that served them. Nothing here is simulated.
                backup/                   encrypted off-host backup and clean-host restore, with
                                          revocation reconciliation so a restore cannot re-admit
                                          somebody removed since the snapshot.
                export/                   the "you can leave" file: records and access *intent*,
                                          with everything it cannot carry named in `limitations`.
```

**The hosted subsystem has its own documentation set**, because it has its own
threat model, its own contracts and its own runbook:
[docs/hosted/](hosted/) holds `CONTRACTS-R3.md` (the control HTTP surface and
the app-host admission order), `THREAT-MODEL.md`, `DECISIONS.md` (the R3-\*
decisions this code cites by number), `DATA-LIFECYCLE.md`, `OPERATOR-ACCESS.md`,
`PROVIDERS.md`, `RUNBOOK-DEPLOY.md` and the acceptance evidence. Each hosted
subdirectory also carries a `README.md` giving one line per file. Start at
[src/lib/hosted/README.md](../src/lib/hosted/README.md).

**Barrels.** Only `actions/defs/` and `importers/` have one, because only they
have a single public surface. Three directories deliberately do **not**:
`supabase/` (a barrel would let a client component reach the service-role
admin client), `navigator/` (a barrel would pull `run.ts` → the store →
`node:fs` into the browser bundle, which is exactly what `shared.ts` exists to
prevent), and `providers/` (`providers/types` is already the documented spine
import; a barrel would make `@/lib/providers` ambiguous with it).

`tests/` mirrors `src/`: `tests/<dir>` covers `src/lib/<dir>`, plus
`tests/api` → `src/app/api`, and `tests/ui` / `tests/shell` / `tests/screens`
→ the matching `src/components` and app screens.

## Deployment pipeline

manifest (working copy) → `diffManifests` → **Changeset** (explanations, cost
delta, warnings) → `deploy.apply` action → policy check (approval? budget?) →
engine creates Deployment + provider `planSteps` → ticker executes steps
idempotently → events appended (replayable) → verify phase (honest health) →
`succeeded` + outputs (URL) → revision recorded → rollback point.

## Key decisions (ADRs)

1. **Embedded JSON/JSONL store** behind a repository module instead of SQLite:
   zero native-module risk on the local Windows toolchain; atomic snapshot
   writes + append-only logs give the durability the product needs at demo
   scale. *(Known ceiling: single process.)*

   **Swappable, and now literally so.** `src/lib/db/store.ts` is a *façade*:
   the contract lives in `src/lib/db/types.ts` (`Store`, `Database`,
   `StoreChange`, `AuditFilter`/`AuditPage`), the behaviour described in the
   rest of this decision lives in `src/lib/db/file-store.ts` as the single
   implementation `FileStore`, and the façade picks one — cached on
   `globalThis`, since the implementations keep process-wide state there — and
   re-exports it under the same names (`db`, `save`, `flush`, `flushPending`,
   `resetDb`, `appendEvent`/`readEvents`, `appendAudit`/`readAuditPage`/
   `readAudit`/`countAudit`, `onChange`/`changed`, `q.*`, `inWorkspace`). The
   ~113 modules that import `@/lib/db/store` are unchanged and cannot tell
   which implementation answers. `ZENITH_STORE` selects it: `file` (the
   default) or `postgres`. `tests/db/contract/` is the table that keeps it
   honest: one ordered scenario — workspace → member → project → environment →
   revision (manifest reachable, accessor non-enumerable, absent from
   `JSON.stringify(db())`) → deployment → events → audit → `onChange` →
   `save`/`flush` → `reset` — run with `describe.each` over a factory list
   that has one row today and takes a second without a line changing here.
   Every method in `Store` is synchronous, because every method in `FileStore`
   is; where Postgres will need a promise the interface says so in a comment
   rather than churning the call sites for an implementation that does not
   exist.

   **The Postgres store (`src/lib/db/postgres-store.ts`).** Supabase over
   PostgREST, under the same synchronous façade, which is only possible because
   the read happens *before* the caller does. `route()` prefetches the caller's
   workspace slice into `RequestState.snapshot` — members by id **or**
   `lower(email)` (an invite names an address and the id only exists once that
   person signs in), then the workspaces those rows name, then everything keyed
   by those ids, plus the install-global settings row and the change-feed
   versions — and the handler then reads and mutates a graph already in memory.
   Outside a request — a script, the seed, a test, a cron pass, a server
   component — there is a process-global snapshot instead, and it is primed
   **explicitly**: `primeProcessSnapshot()`, `inCronScope()` or
   `runInStoreScope()`. There is no implicit third way in. A `db()` that finds
   neither a request scope nor a primed snapshot **throws**, naming those
   entry points. It used to hand back an empty snapshot over `FileStore.db()`,
   which meant an unprimed reader answered out of a different authority with
   no error and no row — a silently empty activity list before the first cron
   tick, and every workspace on the install after it. The two server
   components that relied on that are now explicit: `/overview` opens a
   `runInStoreScope()` for the signed-in caller (and an empty snapshot, never
   the install, when there is no caller), and the public `/preview` page reads
   the four rows it renders by id through a bounded query that has no snapshot
   to widen.

   *Every snapshot owns its graph.* A load allocates a fresh empty `Database`
   and hydrates into that. It used to build over `FileStore.db()` — one object
   per process — while the adopt step truncates and refills the arrays it is
   handed, so two requests served concurrently by one instance shared one
   graph: one awaited anything, the other's prefetch replaced the rows, and the
   first resumed reading the second tenant's data *and* diffing its flush
   against a baseline that no longer described the graph. The isolation is now
   structural rather than a scheduling accident, and it is pinned by
   `tests/db/snapshot-isolation.test.ts` (two interleaved scopes, one flush).

   *Writes are row-level optimistic concurrency.* Every table carries
   `version bigint`; a flush diffs the snapshot against the baseline captured at
   load, writes only the rows that actually moved, and guards each update with
   `.eq("version", loadedVersion)`. **Zero rows updated is a 409** —
   `ApiError("Someone else changed this workspace; reload and retry", 409)` —
   never a silent overwrite, because last-writer-wins is how two admins editing
   one member list quietly lose an edit. Rows the snapshot loaded and no longer
   holds are deleted, scoped to the workspaces that snapshot actually loaded.
   `route()` awaits the flush after **every** mutating request on every host,
   not only serverless: a deferred network write is not a coalescing window, and
   the next request can land on another instance and read the row before the
   write arrives.

   *The change feed is a table, not an emitter.* `onChange` cannot be an
   in-process `EventEmitter` once more than one instance serves the app, so each
   flush bumps `workspace_versions` for the workspaces it touched and records
   which projects moved; listeners poll that one narrow table at the SSE tick
   (300 ms), at most once per window, and only while a listener exists.

   *It is no longer a hybrid.* Phase 2 moved the organisational slice, and
   Phase 3 (below) moved the rest: revisions and their manifests, deployments,
   deployment events, the audit log, findings, navigator runs and alert
   rules/events/outbox are all registered adapters or delegates over Postgres,
   and secrets select a Postgres backend. On `ZENITH_STORE=postgres` the file
   store is **not** a fallback authority for any collection, and nothing writes
   `state.json`: `save()` used to mirror the graph into it, which produced a
   second partial copy of whichever tenant's slice an instance last prefetched
   and that nothing read back. The `FileStore` calls left in the Postgres store
   are `reset()`'s, which is how a seed or a test gets an empty graph, and
   `onChange`'s, which keeps the in-process emitter as a second *notification*
   source so a listener still hears a `reset()` — never as durability, and
   never as a graph a request reads.
   What is genuinely still open is stated where it bites rather than as a
   phase: a flush is a sequence of PostgREST requests, so the product store
   does **not** claim cross-table atomicity, and no feature may be built that
   needs one. Two schema deviations are recorded in the migration itself:
   `Database.settings` is install-global rather than per-workspace (one
   reserved row, `workspace_id = '__install__'`), and invites get a real table
   because they are looked up by address on the sign-in path, projected back
   into `settings.invites` on hydration so no caller changes.

   **Hot and cold.** `state.json` is rewritten in full on every save, so only
   what changes belongs in it. Revision manifests — immutable once written, and
   the largest thing the store holds — live one atomic file each under
   `<ZENITH_DATA>/revisions/<id>.json`, read on demand behind a 32-entry LRU.
   `Revision.manifest` is a **non-enumerable lazy accessor**: every reader
   (`revision.manifest`, in the engine, the providers, the alert and log
   simulators, the security rules, the server-rendered screens) keeps working
   untouched, while `JSON.stringify(db())` never sees a manifest. The one
   consequence for callers is that a `Revision` no longer carries its manifest
   through serialisation, so a route that puts one in a response body attaches
   it explicitly — `q.revisionManifest(id)`; `GET /api/revisions/:id` is the
   only one that does. A pre-split snapshot migrates on first load: side files
   are written *before* `state.json` is rewritten, so an interrupted migration
   simply re-runs.

   Measured with `ZENITH_DATA=<scratch> npx tsx tests/db/bench-manifests.ts <seeded dir>`
   (medians; Windows, 500 serialise samples and 50 whole-save samples):

   | store | bytes serialised / save | serialise | whole save |
   |---|---|---|---|
   | seeded demo, 3 revisions | 14,065 → **9,717** (−31%) | 0.048 → 0.045 ms | 1.13 → 1.36 ms |
   | synthetic, 500 revisions | 1,158,416 → **110,416** (−90%) | 7.27 → 1.09 ms (−85%) | 20.7 → 5.4 ms (−74%) |

   Read the demo row honestly: at three revisions the win is bytes, and
   wall-clock is a wash — a save is a `writeFileSync` plus a `rename` either
   way, and that pair costs more than the serialisation it wraps. The 500-row
   is the one that matters, because the engine saves on **every step
   transition**: the old shape re-serialised a megabyte of deploy history per
   step, forever. Revision *metadata* still grows linearly with deploys, which
   is what the paged `GET /api/projects/:id/revisions` route is for.

   ### Phase 3 — closing the hybrid, and running without a process

   Phase 3 takes the second half of the store to Postgres and, separately,
   answers the question a serverless host raises the moment it does: *who runs
   the background work?*

   **Where each collection lives.** Every table is reached the same way — a
   `CollectionAdapter` registered in `src/lib/db/pg/registry.ts` — and the only
   thing that differs is which module registers it, so four packages extend the
   store in parallel without ever editing one file twice:

   | Module | Collections |
   | --- | --- |
   | `pg/core.ts` (Phase 2) | workspaces · members · invites · connections · projects · environments · settings |
   | `pg/history.ts` | revisions · `revision_manifests` · deployments · `deployment_events` |
   | `pg/audit.ts` | `audit_events` · secrets |
   | `pg/alerts.ts` | findings · navigator runs · alert rules · alert events · alert outbox |

   `pg/all.ts` imports all four in **foreign-key order**, which is registration
   order, which is the order writes run down and deletes run back up. Anything
   that iterates the store — the flush, the snapshot load, and
   `scripts/migrate-to-postgres.ts` — iterates that registry and names no table
   of its own. The migration therefore needed no per-collection cases to gain a
   package's tables; it gained the four **log and side-file** imports instead
   (`events.jsonl` → `deployment_events` preserving `seq` and `ts`,
   `audit.jsonl` → `audit_events` preserving `ts` and keyed on the unique `id`,
   `revisions/<id>.json` → `revision_manifests`, and `secrets.json` → `secrets`
   as a split of `base64(iv).base64(authTag).base64(ciphertext)` into three
   columns, never a decrypt), because those four live in the data directory as
   files rather than in `state.json`.

   **Background work has no process to live in — on two hosts, for two
   different reasons.** The engine's 250 ms ticker, the alert evaluator's 15 s
   pass, the outbox drainer and the hosted job runner all assume one long-lived
   server. A Vercel instance exists for a request and is frozen after it, so
   `src/lib/serverless.ts` turns those timers off there. `ZENITH_STORE=postgres`
   turns the first three off as well, on *any* host: they read the store, `db()`
   answers from a snapshot loaded before the caller ran, and a timer callback
   has no caller — so an unprimed read is a fault, and a fault raised inside
   `setInterval` is a process exit. (The hosted job runner keeps its ticker on a
   long-lived host: it reads the hosted authority, not the product snapshot.)
   What drives the work instead is five internal routes, each of which runs
   **one bounded pass** and returns JSON counts.

   | Route | Pass |
   | --- | --- |
   | `POST /api/internal/tick/engine` | `engineTick()` in a loop under a ~20 s wall-clock budget — many steps per deployment per invocation, stopping the instant nothing is in flight |
   | `POST /api/internal/tick/alerts` | `evaluateAll()` |
   | `POST /api/internal/tick/outbox` | `replayOutbox(60s lease)` — a minute rather than the boot-time zero, because another instance may be mid-send |
   | `POST /api/internal/tick/jobs` | `tickJobs()`, reporting the queue either side |
   | `GET /api/internal/keepalive` | one authenticated read, so a free Supabase project is never paused for inactivity — plus the account-deletion reconcile, which fails closed on Product-Postgres exactly as `DELETE /api/account` does, because it runs the same non-atomic local cleanup |

   All five are authorised by the Vercel convention `Authorization: Bearer
   <CRON_SECRET>`, compared in **constant time** over SHA-256 digests (so that
   neither the value nor its length is recoverable from timing), **401**
   otherwise, and **503** when `CRON_SECRET` is unset — an internal route that
   silently becomes public because a variable was forgotten is a worse failure
   than a tick that does not happen. The bearer is checked *before* anything is
   read, which is why these five do not go through `route()`: `route()`
   prefetches the store before the handler runs, and an unauthenticated caller
   must not be able to make the server load a database.

   **The Hobby-plan constraint, stated once.** Vercel Cron on the Hobby plan
   runs a cron entry **at most once per day**, so per-minute scheduling is not
   available there at all. `vercel.json` therefore schedules only the daily
   keepalive (Vercel attaches the bearer itself once `CRON_SECRET` is set on the
   project), and `.github/workflows/tick.yml` drives the four tick routes on
   GitHub's own floor of five minutes. Between those ticks, `nudge()`
   (`src/lib/server/cron.ts`) covers the case that actually needs sub-minute
   progress: reading a project payload runs one synchronous `engineTick()` when
   that workspace has a deployment in flight — on any host with no ticker
   (serverless, and a long-lived Postgres one), rate-limited to once per five
   seconds per instance, a no-op when nothing is deploying, and unable to fail
   the read.

   **The one timer, and the topology it exists for.** A five-minute external
   schedule is Vercel's answer, and it is not available to a self-hosted
   long-lived process that nobody points a cron at — which is exactly the row
   `DEPLOYMENT-MATRIX.md` §3 calls supported. So `startCronScheduler()`
   (`src/lib/server/cron.ts`), started by `boot()` on that row alone, runs the
   same passes on an unref'd 20 s interval, each through `inCronScopeIfWork()`:
   one-id queries ask whether the pass has anything to do, and only then does it
   hold the same primed unfiltered snapshot a tick route would, single-flight so an
   overrunning pass is never doubled up, and logging rather than throwing on
   failure. It leaves the inherited async context first
   (`outsideSnapshot()`), because the interval is created inside `boot()`, which
   the first request awaits — without that every pass would read one arbitrary
   caller's tenant slice for the life of the process. It refuses to start on
   serverless (frozen instances) and on the file store (which has its own
   timers), and it is the only `setInterval` this layer starts.

   **The snapshot contract for out-of-request work.** On Postgres `db()` reads a
   snapshot loaded *before* the caller ran, and `route()` loads the caller's
   workspace slice. A cron pass has no caller, and a pass that saw one workspace
   would advance one workspace — so every pass runs inside an **unfiltered**
   snapshot: `primeProcessSnapshot(null)`, which is `loadSnapshot(client, null)`,
   which is every workspace and every row. The pass then runs inside
   `runWithSnapshot()` so a nested reader finds the same object, and the
   write-back is awaited before the response leaves — the same "commit before
   ACK" every mutating route obeys. One rule follows from this and is worth
   stating on its own: **an authenticated scheduler request on Postgres loads
   the whole database**, which is exactly right for a pass that must advance
   every workspace and exactly why these routes check their bearer first.
   Nothing else may reach that snapshot by accident: an unprimed read is a
   fault, and boot — which runs before the bearer is checked — does no durable
   catch-up on Postgres for the same reason, deferring it to these passes (to
   the in-process scheduler on a long-lived host, to an external one on
   serverless; boot's log line says which).

2. **Sandbox provider is a first-class citizen**, not a mock: same adapter
   contract as AWS, realistic phased execution, honest labeling. This keeps
   every demo path production-shaped.
3. **AWS ships as Preview = plan + real Terraform export, no apply** until
   credentials exist. Never fake a cloud call.
4. **Actions-first architecture**: agentic control is a consumer of the same
   registry as buttons. The agent ships last but is designed first.
5. **Computed semantic layout** on the System Map: layout derives from the
   graph (Edge → Services → Data strata). Users don't freely drag nodes into
   positions that imply false topology — the category audit showed exactly
   how that lies.
6. **Deterministic Navigator planner v1**; LLM enhancement only when a key is
   present, clearly labeled. No fake AI.
7. **The project payload is pushed, not polled.** Every successful save emits
   an in-process change event naming the projects it touched (`onChange`;
   empty means "unknown, assume any", because one coalesced write can carry
   several callers' mutations). `GET /api/projects/:id/stream` subscribes and
   re-sends the payload — the same body and the same hash as the GET — when
   and only when that hash moves. Nothing is recomputed on a quiet connection.
   The screens keep the 5s poll behind it and fall back to it whenever the
   stream is not *delivering*: no `EventSource`, a connection that errored, or
   one that opened and never spoke (a buffering proxy). Same single-process
   ceiling as the store — an `EventEmitter` on `globalThis` is not a message
   bus, and a second process would see none of it.
