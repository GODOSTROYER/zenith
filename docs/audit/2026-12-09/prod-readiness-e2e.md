# Audit 6/6: production readiness and the stitched end-to-end journey

- **Branch:** `claude/audit-prod-readiness-e2e`
- **Base:** master `06b9c0f`
- **Date:** 2026-12-09
- **Screenshots:** `shots/prod-readiness-e2e/` (master) and `shots/prod-readiness-e2e/integration/` (master + #74 + #67). Each is taken at desktop 1440x900 and mobile 390x844, and none is edited.

Everything below was run in this session:

- a real production Docker image;
- real production `next build` + `next start` servers (NODE_ENV=production);
- a real Supabase Auth (GoTrue v2.177.0) + Postgres 16 for sign-up/sign-in and TOTP MFA;
- Playwright/Chromium for the journey.

No cloud credentials, AI keys or money were used.

## Verdict: **NO-GO** for a public production launch

The sandbox journey works on master: sign up → workspace → import → review with cost → deploy → cost. Every step that makes the product *the user's target journey* either breaks or does not exist yet:

- the GitHub repo connected to a project;
- analysis that reads the repo;
- placement comparison;
- the management mode.

The infrastructure also has launch blockers:

- auth fails **open** when misconfigured;
- no branch protection;
- no scheduled backups;
- the existing-database migration path is blocked.

## Verdict table

| # | Area | Status | Evidence |
|---|---|---|---|
| 1 | Production Docker image builds and runs as non-root, `HEALTHCHECK` healthy | **WORKS** | see "Production image" below |
| 2 | Image or server with empty Supabase vars in `NODE_ENV=production`: every caller is admin | **PROD-BLOCKER** | `src/lib/supabase/middleware.ts:15`, `src/lib/server/actor.ts:28,69`; repro below |
| 3 | Security headers (anti-framing, nosniff) | **BROKEN → fixed here** (CSP/HSTS still **MISSING**) | `next.config.ts` had no `headers()`; fix 6eb2745 |
| 4 | `npm audit --omit=dev` | **WORKS**: 0 vulnerabilities (full audit also 0) | `npm audit --omit=dev --json` |
| 5 | Master CI on HEAD 06b9c0f | **WORKS**: 38 check runs, 29 success, 9 skipped (self-hosted), 0 failures | `gh api repos/GODOSTROYER/zenith/commits/06b9c0f/check-runs` |
| 6 | Branch protection / required checks on master | **PROD-BLOCKER (MISSING)** | `branches/master` → `protected:false`, `enforcement_level:"off"`; rulesets `[]` |
| 7 | Flaky gate tests | **BROKEN (flaky)** | `tests/workers/reconcile-composition.test.ts`: 2 different tests time out on SQL waiters |
| 8 | Platform migrations, fresh DB + re-run (TS migrator, PGlite, raw SQL) | **WORKS**: idempotent | 63/63, then "Already up to date." |
| 9 | Platform migrations on an existing DB below v30 | **PROD-BLOCKER** | contract gate refuses 11/15/28/30 with no override (`migrator.ts:158-161`) |
| 10 | Concurrent migrators | **BROKEN** | 3 parallel `migrate.ts`: 1 ok, 2 fail "Refusing to apply … contract" |
| 11 | v61 on existing duplicate rows | **BROKEN** | unique index creation fails; cleanup is blocked by an immutability trigger |
| 12 | Workers / Temporal in deploy assets | **MISSING** in root compose; k8s images are zero-digest placeholders; migrations image is never built by release.yml | |
| 13 | Health probe | **BROKEN**: `/api/me` is 200 in demo mode and does DB work; no liveness/readiness route | `Dockerfile:123`, `docker-compose.yml:90` |
| 14 | Backups | **MISSING**: nothing schedules `hosted:backup`; platform `pg_dump` is not encrypted; RPO 15 min target vs no job | `scripts/hosted/backup.ts:13-16` |
| 15 | Rate limiting | **BROKEN (weak)**: per-isolate in-memory buckets; the key is a hash of caller-supplied cookie/authorization | `src/lib/ops/edge.ts:56-60` |
| 16 | Logging / observability | **WORKS** (JSON logs, request ids, Prometheus, OTLP) / **MISSING** error tracking | `src/lib/log.ts`, `src/lib/server/request.ts:198` |
| 17 | `vendor/` licences | **WORKS** (ISC shim, Apache-2.0 OPA wasm, MIT logos); repository itself has no LICENSE | |
| J1 | Sign up / sign in (real GoTrue) | **WORKS** | shots 01–02 |
| J2 | Add a GitHub repo (master) | **BROKEN**: anonymous GitHub API → rate-limited → opaque 503 | shots 06, 07b |
| J2' | Add a GitHub repo (master + #74) | **BROKEN/dead-end without a GitHub App**: picker empty, connect disabled | integration i03, i04 |
| J3 | Analysis without an AI key | **WORKS** (static analysis: script run + compose import report). The UI path inherits J2's 503 | see J3 below |
| J4 | Placement comparison | **BROKEN**: needs `ZENITH_CONTROL_SIGNING_JWK`; then always "No placement meets every constraint" | shots 10–12, i06 |
| J4' | #67 compute recommendations | **BROKEN without operator catalog**: 503 `compute_catalog_invalid`; `{}` → 400; no UI | probe below |
| J5 | Choose cloud + manual / Zenith-managed / fully-managed mode | **MISSING** (only a provider choice; AWS is "Preview · no apply") | shots 04, 28 |
| J6 | Deploy to sandbox | **WORKS after MFA enrolment** (first attempt 403: MFA required, even for a simulation) | shots 14–15, 19–24 |
| J7 | Cost visible | **WORKS**: per node, header total, review diff, deploy record, Observe | shots 13, 14, 24, 25, 29 |

## The stitched journey: screen flow

### Master (`next build` with Supabase vars + `next start`, real GoTrue)

| Step | Screen | Result |
|---|---|---|
| 0 | `/` landing | ok (00) |
| 1 | `/signup` → name/email/password → redirected to `/onboarding` | ok (01, 02) |
| 1b | Onboarding step 1, "Create workspace" | ok (03) |
| 1c | Step 2 provider choice: Sandbox / LocalStack / AWS "Preview · no apply" / Zenith managed | ok. The Zenith-managed card was mislabelled "Local emulator" (04); fixed (30) |
| 2 | **Add GitHub repo.** Onboarding has no GitHub option. The only place is `/platform/source` (an admin "Platform" area): Inspect `GODOSTROYER/zenith` | **503** "The action could not be confirmed." (06, 07b) |
| 3 | **Analysis.** Fallback is "Import a file" → paste compose → import report (8 mapped, 3 not imported, each with a reason) | ok (05, 08, 09) |
| 4 | **Placement**, `/platform/placement` → Compare | first: "Capability grants cannot be signed: the control-plane signing key is not configured" (10). With a key: "constraints.userRegions is empty" for the *default* selection (11). With region india: all 16 candidates ruled out (5 no connection, 11 "No price for build_pipeline/web") (12). **Dead end.** |
| 5 | **Choose cloud + mode** | no such screen. The project settings offer "Use the managed platform" plus budgets (28) |
| 6 | System map → "8 pending changes · +$34.00/mo est." → Review → **Deploy to sandbox** | **403**: "Verify your authenticator before continuing" (15, 16). Not announced earlier in the journey. |
| 6b | `/account/mfa/enrol` → TOTP enrolled (real GoTrue MFA) | ok (19–21). The key in shot 20 is a throwaway local factor. |
| 6c | Deploy again | Succeeded r1, Simulation, 9 steps, "+$34.00/mo est." (22–24) |
| 7 | Cost | System map nodes $7/$7/$12/$8, header $34.00/mo est., Observe "Cost & budget $34.00" (25, 29). Odd: `web` and `cache` show **drift** right after the first deploy (25). Mobile header cost pill is clipped at 390px (25-mobile). |

### Integration branch: master + #74 + #67 (local `audit/integration`, same auth setup)

The run was one Playwright browser session (`journey-int/run.js`):

1. Sign-up, workspace and compose import all worked (i01–i02).
2. `/platform/source` is now "Repository connections". "Connect GitHub repositories" is disabled, with "A Zenith operator needs to configure the GitHub App…" (i03). `GET /api/platform/v1/github/binding` → `200 {"appConfigured":false,…}`.
3. The new `/p/int-app/repository` page is "Attach a repository". The picker is empty and "Inspect repository" / "Attach to project" are disabled (i04). **Dead end without `ZENITH_GITHUB_APP_*`.**
4. `/platform/coding-agent` ("Gimbal analysis") offers "Static analysis" (no model) and "Gimbal reasoning with Claude"; it can inspect a public repository (i05). That path uses the same anonymous GitHub fetch as J2.
5. `/platform/placement`: identical dead end (i06). #67 does **not** wire the page to its new API.
6. `POST /api/platform/v1/environments/<env>/compute-recommendations`:
   - `{}` → `400 invalid_request (hardware: custom)`;
   - `{"minimumVcpus":2,"minimumMemoryMiB":4096}` → `503 platform_store_unavailable "A validated compute catalog is not available."` (`compute_catalog_invalid`).
   - Production needs an operator-run `compute:catalog` + `compute:reconcile`, which need cloud API access.
7. Settings (i07), then MFA enrolment → review with cost (i08) → deploy succeeded "+$19.00/mo est." (i09) → Observe $19.00 (i10).

**Where the journey breaks, in order:**

1. A GitHub repo cannot be added without operator GitHub App credentials. Even public inspection fails under load.
2. The project is never linked to the repo on master. The imported services keep build context `"."`, which "is not a repository Zenith can fetch", yet the sandbox "build" still succeeds because it is simulated.
3. Placement never yields a recommendation without a verified real cloud connection and a reconciled catalog.
4. There is no management-mode choice.
5. Deploy needs MFA, with no earlier hint.

## Findings by severity

### PROD-BLOCKER

1. **Auth fails open.**
   - What happens: a production server or image with empty `NEXT_PUBLIC_SUPABASE_*` runs with no sign-in, and every caller is the `local` admin.
   - Where:
     - `src/lib/supabase/middleware.ts:15` (`if (!isSupabaseConfigured()) return NextResponse.next(...)`);
     - `src/lib/server/actor.ts:28,69,75,95`;
     - the only guard is `ZENITH_HOSTED_MODE=1` (`src/lib/hosted/index.ts:55-60`), which no shipped deploy file sets (root `Dockerfile`, `docker-compose.yml`, `deploy/k8s/zenith-api.yaml`);
     - `Dockerfile:42-45` defaults the build args to `""`.
   - Repro (image `zenith:audit`, NODE_ENV=production, uid 1001):
     - `curl localhost:3500/api/me` → `{"configured":false,…}`;
     - `GET /overview` → 200 with no login;
     - container health `healthy`.
   - Fix: refuse to boot when `NODE_ENV=production` and auth is unconfigured, unless an explicit `ZENITH_DEMO_MODE=1` is set. This changes behaviour for anyone who runs the image as a demo, so it needs the user's decision.
2. **No branch protection on master.**
   - `gh api repos/GODOSTROYER/zenith/branches/master` → `protected:false`, `required_status_checks.enforcement_level:"off"`, contexts `[]`. Rulesets and rules are `[]`.
   - The 21-job CI "gate" is advisory, and direct pushes are allowed.
3. **Existing platform DBs below schema v30 cannot be upgraded.**
   - Migrations 11, 15, 28 and 30 are classed as contract migrations with no registered LIFE-10 approval. `ZENITH_ALLOW_CONTRACT_MIGRATIONS` only covers 42/49/51/57/58/61 (`src/lib/controlplane/db/migrator.ts:158-161`).
   - Repro: seeded v15 DB → `npx tsx scripts/platform/migrate.ts --url …` → `Refusing to apply: migration 28 ("incident_stability_hardening") is contract …`.
   - The SQL-file path (`supabase/migrations/0026_platform_core.sql`) bypasses the gate, which is inconsistent.
4. **No scheduled backups.**
   - `scripts/hosted/backup.ts:13-16` is a TODO.
   - The runbook (`docs/hosted/RUNBOOK-DEPLOY.md:172-224`) lists schedule, retention and key custody as unknown and says restore was never run.
   - `deploy/slo/slo-definitions.json:110-125` claims RPO 900 s.
   - The platform `pg_dump` (`src/lib/ops/recovery/backup.ts`) is unencrypted.
5. **GitHub source on a shared server IP.**
   - Public inspection is unauthenticated, so GitHub's 60 requests/hour per IP limit is shared by every user of a deployment. One inspection costs about 5 calls.
   - Observed: `[fetchlog] https://api.github.com/repos/godostroyer/zenith 403 … "API rate limit exceeded"`. The UI shows only "The action could not be confirmed."
   - Where: `src/lib/sources/github/runtime.ts:48,51,71` maps every failure to `unavailable`, and the client drops even that message.
   - A launch that relies on "add a GitHub repo" needs the GitHub App (#74) or an authenticated fallback, and a specific rate-limit error.
6. **Deploy assets are incomplete for the real topology.**
   - Root compose has no worker, Temporal or Postgres.
   - `deploy/k8s/*.yaml` use `registry.invalid/…@sha256:000…`.
   - `deploy/k8s/zenith-api.yaml` runs `replicas: 2` with a read-only root and no `/data` mount, which conflicts with the single-writer rule (`docs/hosted/RUNBOOK-DEPLOY.md:17-30`).
   - `deploy/self-hosted/migrations.Dockerfile` is never built by `.github/workflows/release.yml:108-111`.
   - The docs disagree on Vercel: `RUNBOOK-DEPLOY.md:226-247` says "not a valid host", while `DEPLOYMENT-MATRIX.md:50-66` says "Supported".

### BROKEN

1. **Placement dead end** (shots 10–12, i06):
   - It needs `ZENITH_CONTROL_SIGNING_JWK`, which is not in `.env.local.example` or the demo docs.
   - The default "Use manifest user regions" fails for any imported manifest.
   - With a region, every unconnected cloud is rejected on `No price for (unsupported managed build profile: build_pipeline/web)`. Unconnected discovery therefore shows nothing priced for any app that has a `build` service.
2. **#67 API:**
   - Not reachable from the UI.
   - `{}` is rejected (`src/lib/compute-catalog/recommend.ts:54`).
   - In production it requires reconciled evidence (`admitted-catalog.ts:31`) and returns 503 until operators run the `compute:*` pipeline.
3. **The MFA gate on a sandbox deploy is only discovered at the last click.** Result: 403 on `POST /api/actions/deploy.apply` (shot 15).
4. **Health probe:** `/api/me` is healthy in demo mode, does boot/DB work, and shares the anonymous rate-limit bucket. There is no `/healthz` or `/readyz` for the API.
5. **Concurrent migrations fail spuriously**, and **v61 fails on legacy duplicate `cleanup_writer_holds` rows**. The migrator error text points at `0014_platform_core.sql`, which is stale; it should be 0026 (`migrator.ts:6,106,115`).
6. **Flaky CI tests** (from run logs):
   - `tests/workers/reconcile-composition.test.ts`:
     - run 47231867475, 2026-12-03T23:59Z: "timed out waiting for actual cancelled sweep SQL waiter";
     - run 46534901136: "default controller exact SQL waiter".
   - `tests/workflows/critical-schedule.test.ts`: port exclusivity (run 48277334850).
   - `tests/slo/slo.engine.test.ts`: `expected -1 to be >= 2` (run 48277321260).
   - Locally the file passed 3/3 in default mode (about 33 s, almost all import time) and 3/3 gated with real PG + Temporal (63–73 s). I could not reproduce the timeout.
7. **Edge rate-limit key** is a hash of caller-supplied cookie/authorization (`src/lib/ops/edge.ts:56-60`). Random cookies mint new buckets. Buckets are per process.
8. **#74 on its own:**
   - `npm run lint` crashes (`eslint.config.mjs:16-19` requires minimatch 11.0.4; master uses the shim).
   - 4 new test failures: `release-gates` ×2, `guest-file-write-gate`, and the `next-lint` load error.
   - It removes `publish-aws-template.yml` from the release-gates list.

### MISSING

- **Management modes:** manual / Zenith-managed / fully Zenith-managed are not modelled anywhere. The only choice is provider = `zenith` ("Run on infrastructure Zenith operates").
- **Real AWS deploy from the onboarding journey:** AWS is "Preview · no apply" in onboarding.
- **Linking an analysed repo to a project** (master), and therefore deploying code from GitHub.
- Error tracking (no Sentry/instrumentation, no unhandledRejection handler).
- CSP and HSTS.
- About 240 runtime env vars are not in `.env.local.example`, including `ZENITH_CONTROL_SIGNING_JWK`, `ZENITH_GITHUB_APP_*`, `ZENITH_TEMPORAL_*` and `ZENITH_WORKER_*`. The example claims "Every value here is optional", which is false in production.
- A Helm chart for the API or worker.
- A repository LICENSE.

### WORKS (verified)

- The Docker production image builds: 558 MB, uid 1001, `/data` volume, healthy.
- `npm audit` reports 0 vulnerabilities, prod and dev.
- Master HEAD CI is green.
- Migrations are idempotent on a fresh DB (TS, PGlite, SQL).
- The execution worker fails closed on missing config.
- Real Supabase sign-up/sign-in and TOTP MFA.
- Onboarding, compose import with an honest report, review diff with per-change cost, simulated deploy with steps, and cost on map/header/deploy/Observe.
- `/api/internal/keepalive` cron is bearer-authed (`src/lib/server/cron.ts:145-165`).
- Structured logs with request ids.

## J3: analysis without an AI key

- **Static analysis works with no key.** Running the same inspector the route uses (`createGithubSourceInspector`, `src/lib/sources/github/inspect.ts:97`) on `GODOSTROYER/zenith@06b9c0f` returned:
  - a monorepo with 4 build candidates: root `Dockerfile` (medium), `deploy/zenithd/acceptance` and `docker/recipe` (high), and `go` (buildpack);
  - "6 other Dockerfile(s) … not chosen";
  - `execution: "static_only"`.
- The compose importer maps services, resources and bindings, with an explicit "assumed / exact / not imported" report (shot 09).
- **With a key** (code reading only, no key available):
  - `ANTHROPIC_API_KEY` enables `src/lib/coding-agent/anthropic.ts` and Navigator (`src/lib/navigator/run.ts`).
  - #74's coding-agent page labels this "Gimbal reasoning with Claude", which "sends selected, redacted code".
  - Without the key, the static method is the default, and the UI says so (i05).

## Fixes made on this branch

| Commit | Change | Test |
|---|---|---|
| 6eb2745 | `next.config.ts`: `headers()` adds `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff` and `Permissions-Policy: camera=(), microphone=(), geolocation=()` to every path. Values are identical to the hosted gateway's (`src/lib/hosted/gateway/guard.ts`), so hosted-app responses cannot get conflicting values. | `tests/security/baseline-headers.test.ts`. Also verified on a rebuilt production server: `curl -sI localhost:3400/login` shows all three. |
| 6eb2745 | `step-provider.tsx`: the Zenith managed platform card said "Local emulator"; it now says "Managed by Zenith" (`providerChipLabel`). | Same test file. Screenshot 30. |

Also checked:

- `npx tsc --noEmit` is clean.
- eslint on the changed files is clean.
- The onboarding screen tests pass, 11/11.

## Reproduce

```bash
# production image
#   This sandbox needed a scratch Dockerfile that only swaps the registry host
#   (Docker Hub 429) and trusts the egress proxy CA; app layers are unchanged.
docker build -t zenith:audit .
docker run -d -p 3500:3400 zenith:audit
curl -s localhost:3500/api/me             # {"configured":false,...} -> open admin in production
curl -sI localhost:3500/ | grep -i frame  # (before fix) nothing

# real auth for the journey: GoTrue + Postgres (+ a /auth/v1 proxy adding CORS)
docker run -d --name zauthpg --network host -e POSTGRES_PASSWORD=… -e PGPORT=55433 postgres:16-alpine
docker run -d --name zgotrue --network host -e GOTRUE_DB_DATABASE_URL=… -e GOTRUE_JWT_SECRET=… \
  -e GOTRUE_MAILER_AUTOCONFIRM=true -e PORT=9999 supabase/gotrue:v2.177.0

# app
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<anon jwt> npx next build
ZENITH_STORE=file ZENITH_FAST=1 ZENITH_AGENT_CONTROL=0 ZENITH_DATA=$(mktemp -d) ZENITH_PLATFORM_DB=pglite \
  ZENITH_SECRET_KEY=$(openssl rand -hex 32) npx next start -p 3400
# placement additionally needs ZENITH_CONTROL_SIGNING_JWK (Ed25519 JWK from
# src/lib/credentials/signing/keygen.ts generateSigningJwk("EdDSA"))

# migrations
npx tsx scripts/platform/migrate.ts --url postgres://…/fresh       # 1..63
npx tsx scripts/platform/migrate.ts --url postgres://…/fresh       # Already up to date.
# existing v15 DB -> "Refusing to apply: migration 28 … is contract"

# CI / protection
gh api repos/GODOSTROYER/zenith/branches/master --jq '.protected,.protection'
gh api 'repos/GODOSTROYER/zenith/actions/runs?branch=master&per_page=50'
npm audit --omit=dev --json

# integration branch (local only, not pushed)
git worktree add ../zenith-int -b audit/integration master
git fetch origin pull/74/head:pr74 prepan
git merge --no-ff pr74      # clean
git merge --no-ff prepan    # conflicts: package.json, package-lock.json (cross-spawn 7.1.2 vs 7.1.1),
                            # tests/middleware/platform-bearer.test.ts (route count -> 128)
```

### Integration branch results

The branch is local only: `audit/integration` = `6d1d1c5` (#74) + `dcd6fcc` (#67). Merging in the reverse order gives a byte-identical tree.

- `tsc`: passes.
- `npm run lint`: crashes. This comes from #74's `eslint.config.mjs`.
- `next build`: passes, but skips lint.
- Full vitest suite (`--maxWorkers=2`, 1415 s): **7 files / 13 tests fail out of 26 332**.
  - 5 come from #74 (release-gates ×2, guest-file-write-gate, the next-lint load error).
  - 8 already fail on master in this container: it runs as root, and Node is 22.23.5 instead of 22.23.3.
  - None is caused by combining the two PRs.
- #67's `tests/compute-catalog/*` all pass.

## What remains for production (ordered by what blocks launch)

1. **Fail closed on auth:** refuse to boot when `NODE_ENV=production` and auth is unconfigured, unless demo mode is explicitly set. Set `ZENITH_HOSTED_MODE=1` in every shipped prod manifest. *(user decision)*
2. **Protect master:** require the CI gate jobs and a PR review. *(repo admin)*
3. **Backups:** schedule `hosted:backup` and the encrypted platform dump, run a restore drill, and reconcile the RPO/RTO numbers.
4. **Migration path for existing DBs:** register approvals for contract migrations 11/15/28/30, or document a squash baseline. Fix the concurrent-migrator baseline race and the v61 de-dup. Build and publish the migrations image.
5. **GitHub:**
   - land #74 after fixing its lint guard and its 4 test regressions;
   - provision the GitHub App (`ZENITH_GITHUB_APP_ID`, private key file, client id/secret files, webhook secret);
   - authenticate public inspection and surface rate-limit errors.
6. **Placement:**
   - put the control signing key in deploy docs and `.env.local.example`;
   - price `build_pipeline/web` for unconnected discovery;
   - default the user region;
   - wire #67's API into `/platform/placement`;
   - run `compute:catalog` + `compute:reconcile` in the operator pipeline;
   - rebase #67 onto master (cross-spawn 7.1.2, bearer route count 128).
7. **Management mode (manual / Zenith-managed / fully managed):** product design plus implementation. It does not exist yet. Real AWS apply from onboarding is also not offered.
8. **Journey UX:**
   - announce the MFA requirement before deploy, or relax it for simulations;
   - add a GitHub step in onboarding;
   - link the analysed repo to the project's services;
   - investigate the drift shown immediately after the first sandbox deploy;
   - fix the clipped mobile cost pill.
9. **Ops:**
   - add a real `/healthz` and `/readyz`;
   - add a shared (DB/Redis) rate limiter keyed on a trusted IP header;
   - add error tracking;
   - add CSP and HSTS;
   - complete the env inventory;
   - make the k8s manifests real (images, `/data`, single replica, or the Postgres store);
   - resolve the Vercel contradiction in the docs.
10. **CI hygiene:**
    - de-flake `reconcile-composition` (collection takes about 30 s of imports; deadline-based SQL waiter waits);
    - de-flake `critical-schedule` (port races);
    - de-flake `slo.engine` (timing).
