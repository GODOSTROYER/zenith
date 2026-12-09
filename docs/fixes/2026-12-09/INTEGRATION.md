# Integration: the seven 2026-12-09 production-fix branches

- **Branch:** `integration/prod-2026-12-09`, from master `06b9c0f7`.
- **Inputs:** the seven fix branches below, each 0 commits behind master. Their reports are `docs/fixes/2026-12-09/<area>.md`.
- **Push and PRs:** nothing has been pushed from this session. The push was refused by the session's permission check and is waiting for the user's decision. No PR was opened, merged, closed or commented on. `deploy/execution-worker` (PR #60) and the Dependabot PRs were not touched.

## 1. Merge order

Every merge is `--no-ff`, so each fix branch stays one first-parent step and can be reverted or split out.

| # | Branch @ head | Merge commit | Why this position |
|---|---|---|---|
| 1 | `fix/prod-infra` @ `1a21a62` | `d5fa6db` | Runner, compose, k8s and env inventory: the base everyone else's docs and deploy files add to. |
| 2 | `fix/auth-hardening` @ `56876af` | `580540d` | D1/D2/D4/D5, CSP. Later branches resolve against its middleware, MFA routes and principal. |
| 3 | `fix/github-connect` @ `eaf82b5` (PR #74 + fixes) | `22429bf` | Owns platform 0064–0067 and Supabase 0028/0029, which are already in PR #74 and must not move. |
| 4 | `fix/api-keys` @ `91d0cc8` | `37f6f38` | Its migration is renumbered after PR #74's (→ 0068). |
| 5 | `fix/analysis-ai` @ `2800001` | `bde995d` | Conflicts with PR #74's coding-agent and Source page, so it merges after #74. |
| 6 | `fix/cloud-catalog` @ `3bac5dd` (PR #67 + master) | `89f1d87` | Also adds the single demo-mode helper. |
| 7 | `fix/modes-deploy-cost` @ `cb89003` (same PR #67 base) | `e5552b9` | Last: the tier helper, `recommend.ts` and cost build on 2 and 6. |

**Follow-up commits:**
- `c217885`: items 8 and 10.
- `870285c`: lint.
- `2852131`: RUNNING.md.
- `8f06550`, `ff555f1`, `40e3c5a`: fixes found by the unit shards.
- `1ced356`: the E2E fix and evidence.

## 2. Conflicts and how they were resolved

| Where | Branches | Resolution |
|---|---|---|
| `.env.local.example` (header, GitHub App block, production-required block) | prod-infra, auth, github-connect | Union. The D1 header plus the ENV-INVENTORY pointer. The GitHub App block comes before the "Production-required" block. The empty-`ZENITH_PLATFORM_ORIGIN` note is reworded for item 9. |
| `Dockerfile` HEALTHCHECK | prod-infra vs auth | Kept `/api/healthz`, which is liveness only. A keyless production image exits at boot anyway (D1). |
| `docker-compose.yml` | prod-infra vs auth | The `full` profile is kept. The D1 note is moved to the header and covers `app` and `full`. The full-profile API passes `ZENITH_DEMO_MODE` through, empty by default, so it fails closed. |
| `deploy/k8s/zenith-api.yaml` header | prod-infra vs github-connect | Union of both comment blocks. |
| Supabase migration list, `platform-coverage` list | auth vs github-connect | Renumbered; see §3. |
| `tests/controlplane/migrations.test.ts` | prod-infra, github-connect, api-keys | prod-infra's helper names are kept. The historical contract-refusal list gains 64/66/67. `api_keys` is added to the expected tables (schema 68). PR #74's applied lists include 68. |
| `principal.ts` | auth (D4) vs api-keys | The `zk_` branch runs first. The `za_` path then calls `assertBearerSurface`, then `requireAgentControlForBearer()`. Workspace API keys are not governed by `ZENITH_AGENT_CONTROL`. |
| `mfa-routes.ts` | auth, api-keys, modes | Auth's `stepUpRequirement` and PR #74's route regex are kept, plus the `api-keys(/{id}/revoke)` token. modes' `deployStepUpExempt` is removed (item 5). |
| `migrations/index.ts`, `wave5-compat`, `platform-bearer` count | github-connect, api-keys, cloud-catalog | `0068_api_keys`. 68 contiguous. The route count is 119 + 8 (PR #74) + 3 (api-keys) + 1 (compute-recommendations) = **131**. |
| `src/lib/coding-agent/*` (13 files) | analysis-ai vs PR #74 | Both branches added redaction, so the two are layered (see below). PR #74's worker-capability lease is kept as the web-side `modelConfigured`; the web still never reads `ANTHROPIC_API_KEY`. analysis-ai's bounded retries, SDK `logLevel` pin and `model_*` provider codes are kept. |
| Source page (`page.tsx`, `source-panel.tsx`) | analysis-ai vs PR #74 | PR #74's repository-connections page is kept. analysis-ai's deploy plan (`InspectionResult`) and **Apply to project** now render from the `RepositoryPicker` through a new `onInspection` callback. An empty inspect root means the whole repository, so multi-app repos ask for an app; `.` means the root app. Re-planning one app pins the inspected commit. |
| `run-controls.tsx`, `src/lib/client/api.ts` | analysis-ai vs PR #74 | PR #74's `api()` call is kept. `ApiError` gains `reason` (`details.reason`), so `runCallErrorText` still gives the `model_not_configured` and MFA messages. |
| `DEPLOYING.md` coding-agent paragraph, checksum inventory | analysis-ai, github-connect, api-keys | One paragraph. Row 68 added, with the `api_keys` sha256 `4c78ea2e…53faf`. |
| `src/lib/placement/recommend.ts` | cloud-catalog vs modes | Item 6, as the modes report describes: cloud-catalog's baseline and unplaced hunks, modes' `withFlatItems`, and the unused `SIMULATED_PROVIDERS` / `LOCATION_FREE_KINDS` deleted. |

**Redaction layering.** The `redactSourceFile` function in `redaction.ts` masks repository text in two passes:
1. analysis-ai's `redactSecrets` writes kinded markers (`[REDACTED:<kind>]`), which are counted per run.
2. PR #74's line-preserving rules then catch whatever is left.

The PR #74 rules now treat kinded markers as already masked, including a marker followed by a JSON-escaped `\n` and a marker in a URL password. All 13 fixture secrets are masked and counted by kind.

### The integration items

1. **Authorship.** Not done; waiting for the user's confirmation in this session (see §7). The fix branches' authorship is untouched. Integration commits use this session's default identity and attribution trailers.
2. **Platform numbering.** See §3.
3. **Supabase numbering.** See §3.
4. **One demo-mode helper.** `demoModeFlag()` / `isDemoMode()` / `anySupabaseVariableSet()` in `src/lib/supabase/env.ts`. They are used by:
   - the boot verdict (`auth-boot.ts`);
   - the request path;
   - the ephemeral signing key (`demo-signing-key.ts`);
   - the compute snapshot fallback.

   Exactly `1` turns demo on. cloud-catalog also accepted `true`, but the D1 tests require the strict spelling. The ephemeral key needs demo on, AND no Supabase variable (URL, publishable or anon), AND no configured control key. A test covers every spelling across the three consumers.
5. **One tier concept.** `src/lib/domain/environment-tier.ts` is `simulated | standard | unverified | production`, and `step-up-policy.ts` decides through it.
   - **No step-up:** sandbox, LocalStack and demo deploys.
   - **Always AAL2:** production and approval-required targets, an unverifiable connection (which modes had treated as sandbox), invites, secrets, connections, `deploy.approve` and API-key mutations.
   - **Tests:** `mfa-deploy-tier.test.ts` (seeded deployments; the stored target wins over the body's scope) and `step-up-policy.test.ts` (API-key routes).
6. **`recommend.ts`.** See the table above.
7. **Health probes.** `src/middleware.ts` lets `GET`/`HEAD` `/api/healthz` and `/api/readyz` through before `edgeAdmit` and the cookie gate. `tests/middleware/health-probes.test.ts` shows other methods and lookalike paths still meet the gate.
8. **GitHub error codes.** One vocabulary: `repo_not_found` 404, `repo_private` 403, `rate_limited` 429 (with `retryAfterSeconds`), `repo_too_large` 413 and `github_unavailable` 503, all in the JSON body.
   - The classifier moved to `src/lib/sources/source-errors.ts` and gained `too_large` (code and 413). The Source page and the repository picker both use it for coded errors; a bare status keeps PR #74's wording.
   - A test asserts that every code in `GITHUB_FAILURE_CODE` is classified.
9. **Empty `ZENITH_PLATFORM_ORIGIN`.** `configuredOriginSetting()` in `public-origin.ts` treats blank as unset. It is used by `mfa.ts`, `public-origin.ts`, `waitlist/http.ts` and `teardown-session.ts`. `SUPABASE_PUBLIC_KEY` now falls through an empty publishable key to the anon key. Test: `tests/auth/empty-platform-origin.test.ts`.
10. **Shared files.**
    - `ENV-INVENTORY.md` is regenerated, and the drift test passes.
    - DEPLOYING.md gains rows for `ZENITH_AGENT_CONTROL`, `ZENITH_API_KEY_RATE_LIMIT`, `ZENITH_TRUSTED_IP_HEADER`, `ZENITH_TRUSTED_PROXY_HOPS` and `ZENITH_BACKUP_AGE_RECIPIENTS`; `operator-docs.test` passes.
    - `next.config.ts` keeps one `headers()`.
    - `inventory.ts` merged cleanly; the sensitive-inventory test passes.
    - RUNNING.md has one demo paragraph.

### Bugs already present on single fix branches, fixed here

| Bug | Branch that has it | Fix |
|---|---|---|
| prod-infra's two real-Postgres suites under `tests/controlplane` are auto-discovered into `platform-postgres`, but the pinned counts weren't updated. 32 tests fail on `fix/prod-infra` alone. | prod-infra | Declared as `PROD_INFRA_MIGRATION_POSTGRES_REQUIREMENTS`, excluded from predecessor comparisons the same way as PR #74's GitHub/analysis group. Lane count 1198 → 1200. A test for the new requirements. The `critical-schedule.test.ts` sha pin follows prod-infra's de-flake; test names are unchanged. |
| `env-inventory.mjs` mentions `ZENITH_LIVE_` in a comment, so `live-scope-coverage` treats it as a live harness. | prod-infra | Comment reworded. |
| `restore.sh` SQL `from information_schema.tables` is read as a Docker `FROM` by `image-pins`. | prod-infra | SQL on one line. |
| `navigator/server-actions` still asserts the email rebind that D5 removed. | auth-hardening | The test now asserts D5. |
| `compute-catalog/recommend-route` `za_` cases fail under D4. | auth (with PR #67) | `ZENITH_AGENT_CONTROL=1` in that suite, as auth did for the other bearer suites. |
| The VM price card showed only one cloud: the top-N slots were all Fly. | modes | It now lists the pick, then each cloud's `providers[*].best`, cheapest first. Test added. |
| `eslint` errors on `require()` in analysis-ai's and modes' CommonJS evidence harnesses. | analysis-ai, modes | A file-level disable, the same as github-connect's harness. |

## 3. Final migration numbering

**Platform** (`src/lib/controlplane/db/migrations`, contiguous 1–68):

| Version | Name | From | Class |
|---|---|---|---|
| 64 | `github_repository_grants` | PR #74 | contract |
| 65 | `coding_agent_lifecycle` | PR #74 | expand |
| 66 | `coding_agent_jsonb_shapes` | PR #74 | contract (pre-flight / opt-in quarantine) |
| 67 | `github_repository_name_history` | PR #74 | contract |
| **68** | `api_keys` | fix/api-keys, was 64 | expand; SQL and checksum unchanged (`4c78ea2e0cba320b0432aeac4dc5c52b2189ab5898ed4b961161b4c5dcc53faf`) |

- `0026_platform_core.sql` stays as committed on master: the api-keys regeneration of 0026 was dropped.
- The current cumulative snapshot is `0029_platform_core.sql`, re-emitted with `npx tsx scripts/platform/emit-sql.ts` and including 68.
- A legacy database coming from v60 or earlier now needs `ZENITH_ALLOW_CONTRACT_MIGRATIONS=…,61,64,66,67`. The runner prints the exact list.

**Supabase** (`supabase/migrations`):

| File | From |
|---|---|
| `0028_github_waitlist_identity.sql` | PR #74 (kept) |
| `0029_platform_core.sql` | PR #74 snapshot (kept; regenerated with 68) |
| `0030_member_email_rebind_to_invites.sql` | auth-hardening, was 0028 |
| `0031_revoked_sessions.sql` | auth-hardening, was 0029 |

`scripts/ci/apply-supabase-migrations.sh` lists all 31.

## 4. Checks (Node 22.23.5, root, 4 CPUs)

| Check | Command | Result |
|---|---|---|
| Typecheck | `NODE_OPTIONS=--max-old-space-size=8192 node scripts/ci/run-gate.mjs core --run --step typecheck` | **pass** |
| Lint | `node scripts/ci/run-gate.mjs core --run --step lint` | **pass**: 0 errors, the 3 vendored opa-wasm warnings as on master |
| Unit 1/3 | `ZENITH_FAST=1 node scripts/ci/run-gate.mjs core --run --step unit --shard 1/3` | 9117 pass, 5 fail: env-only, see below |
| Unit 2/3 | `… --shard 2/3` | 9114 pass, 8 fail: env-only or load, see below |
| Unit 3/3 | `… --shard 3/3` | 8887 pass, 2 fail: env-only |
| Release gates | `npx vitest run tests/ci/release-gates.test.ts` | **148/148** |
| Migrations, PGlite | `npx vitest run tests/controlplane/migrations.test.ts tests/controlplane/migration-compat.test.ts tests/controlplane/wave5-compat.test.ts tests/controlplane/db/migrations-prod-infra tests/migrations tests/api-keys/migration.test.ts` | **95 pass**, 18 skipped (Postgres-only) |
| Migrations, real Postgres 16.16 | the same, with `ZENITH_TEST_PLATFORM_PG_URL=postgresql://…:55477/zplat` | **142/142**, none skipped |
| Supabase SQL, fresh PG 16 and PG 17 | `SUPABASE_DB_URL=… bash scripts/ci/apply-supabase-migrations.sh` | **"All 31 committed migrations applied and verified."** on both |
| Supabase SQL, local Supabase | `npx supabase migration up --local` | 31 applied; `public.revoked_sessions` and `platform.api_keys` present |
| `docker compose --profile full` | see §5 | **all healthy** |

**Remaining unit failures.** Each was re-run alone on master `06b9c0f` in this container and fails the same way there.
- `tests/acceptance/default-stack-shutdown-diagnostics.test.ts` (4) and `tests/deploy/default-stack-j4.test.ts` (3): `default-stack:requires-unprivileged-host-user`, because the container runs as root.
  - The final shard run showed 7 j4 failures. That was under load, while two `next build`s and a Docker image build ran at the same time. Alone it is 3, as on master.
- `tests/ci/guest-file-write-gate.test.ts` (1): fails identically on master here.
- `tests/machines/ssm-documents.test.ts` (1): `getent` is missing.
- `tests/hosted/build/recipe-worker-child-compatibility.test.ts` (1): pins Node 22.23.3.
- `tests/ci/packaged-workers.test.ts` "native process supervisor" (1): failed only under that load. It passes alone, as github-connect's report also saw.

Nothing was skipped, retried or weakened to get these results. Every test I changed is listed in §2 with its reason.

## 5. Runtime verification

### Production build with auth on (stitched E2E, one Playwright run)

**Setup:**
- `next build && next start` with local Supabase (`npx supabase start`, all 31 migrations), Mailpit and TOTP.
- `ZENITH_STORE=postgres`, `ZENITH_PLATFORM_DB=postgres`, `ZENITH_COMPUTE_SNAPSHOT_FALLBACK=1`.
- GitHub HTTP is mocked server-side (`integration-e2e/mock-github-int.cjs`). Every browser request that leaves localhost is aborted or stubbed.

**Files:**
- Harness and results: `docs/fixes/2026-12-09/integration-e2e/` (`results.md`, `results.json`, `logs/`).
- Screenshots: `shots/integration/`, as `-desktop.png` (1440×900) and `-mobile.png` (390×844).

| Step | What | Result | Error / evidence |
|---|---|---|---|
| 1 | Sign up → Mailpit confirm → onboarding → workspace | **PASS** 5/5 | `01a`–`01g` |
| 2 | TOTP enrol → create API key in UI → curl 200 → revoke in UI → curl 401 | **PASS** 5/5 | 401: "The API key is invalid, expired or revoked." `02a`–`02g` |
| 3 | Connect GitHub (mock App, PKCE) → list repos → branch `develop` → attach | **PASS** 8/8 | `03a`–`03g` |
| 4 | Source analysis (no AI key) → deploy plan → Apply to project | **PASS** 3/3 | "Plan applied … 1 service, 1 route". `04a`–`04c` |
| 5 | Placement compare across AWS/GCP/Azure/DO/Hetzner/Fly → Use this cloud | **FAIL** 6/7 | `UI table shows rows for all six clouds: {"seenInTable":["Fly"]}`. The API priced all six from `public_price_snapshot`. **Fixed after the run** in `1ced356`, covered by a unit test; this E2E step was not re-run. |
| 6 | Modes: manual (OpenTofu archive inspected), Zenith-managed (readiness gaps), fully managed (requirements) | **PASS** 7/7 | `manual-workspace-listing.txt`, `06a`–`06g` |
| 6b | Set up an AWS preview connection and a production environment (AAL2) | **PASS** 2/2 | |
| 7 | Sandbox deploy at AAL1 (same user, TOTP not completed) → cost shown, labelled simulated | **FAIL** 6/7 | The deploy returned 200 and "Simulation complete", and $92.49/mo "Simulated: not billed" showed in the header, review and running cost. But the success panel stayed on "pricing this revision…" for more than 45 s: live updates under `ZENITH_STORE=postgres`, see §6. `07a`–`07f` |
| 8 | Production-tier action at AAL1 asks for MFA | **PASS** 4/4 | Invite 403 and `deploy.apply` to production 403: "Verify your authenticator before continuing with this privileged action." `08a`–`08d` |
| egress | No browser request leaves localhost | **PASS** | 3 github.com requests, all served by the local stub |

### Keyless production build

| Check | Result |
|---|---|
| No Supabase and no flag → `next start` | **refuses**: "REFUSING TO START: Zenith would serve every visitor as an unauthenticated admin.", exit 1 (`logs/server-keyless-refuse.log`) |
| `ZENITH_DEMO_MODE=1` | **PASS**: banner on `/` and `/overview`; ephemeral signing-key warning; placement compare without a configured key; sandbox deploy "deployed $283.03/mo est." (`demo-01`–`demo-06`) |

### `docker compose --profile full up`

| Check | Result |
|---|---|
| Without `ZENITH_DEMO_MODE` | api unhealthy with "REFUSING TO START" (D1, intended) |
| With `ZENITH_DEMO_MODE=1 … up -d --wait` | rc 0. api, execution-worker (polling `temporal:7233` over TLS), temporal, platform-db and localstack healthy; dev-init, migrate and temporal-setup exited 0 |
| migrate | applied 1…68 |
| Probes | `/api/healthz` 200, `/api/readyz` 200 `schema_current`. With platform-db stopped: readyz 503 `platform:platform_unreachable`, healthz still 200. |

**Building the images here** needed this container's egress-proxy CA, passed as an optional BuildKit secret through modified Dockerfile copies kept outside the repo. `deploy/backup/Dockerfile` already supports this. `Dockerfile`, `deploy/self-hosted/migrations.Dockerfile` and `docker/worker.Dockerfile` do not; see §6.

## 6. Remaining blockers

### Needs code

1. **Live updates stop under `ZENITH_STORE=postgres`** (E2E step 7).
   - **Symptom:** the project SSE stream (`src/app/api/projects/[id]/stream/route.ts:49-80`) pushes only its first payload. After a deploy the success panel stays on "pricing this revision…" and "N pending" stays until a reload.
   - **Why the UI stays stale:** the stream connects, so `project-context.tsx:126-139` turns off the 5 s poll.
   - **Origin:** no fix branch touched these files. This is on master; the file store is unaffected.
   - **Suspect:** `postgres-store.ts:736-790` (`pollFeed` / `announce`), or a stale snapshot inside the SSE loop.
2. **No E2E re-run for step 5.** The VM-price fix (`1ced356`) is unit-tested only.
3. **MFA screen links run together.** `account/mfa/mfa-flow.tsx:110,136` puts two links with no gap ("Return to reviewBack to account").
4. **Wrong MFA text in demo mode.** `platform/layout.tsx:8` says "Verify your authenticator" even in demo mode, where there is no sign-in.
5. **Dockerfiles can't take the proxy CA.** `Dockerfile`, `deploy/self-hosted/migrations.Dockerfile` and `docker/worker.Dockerfile` don't accept the optional `build_ca` BuildKit secret that `deploy/backup/Dockerfile` does, so they can't be built behind a TLS-intercepting proxy. This is optional.
6. **Open items carried from the fix reports, not touched here:**
   - executing a `zk_`-proposed operation on the native Postgres dispatch path (api-keys);
   - edge-rendered pages still accept a revoked cookie until token expiry (auth);
   - k8s GitHub App secret files (github-connect);
   - monorepo build context (analysis-ai);
   - the placement UI doesn't stage the solver's spec overrides (modes);
   - backup image pinning (prod-infra).

### Needs the user (credentials or admin)

- **Authorship (item 1):** confirm or decline re-authoring Claude-authored commits as Arnav Bule without AI trailers; see §7.
- **Push:** allow pushing `integration/prod-2026-12-09`; the session's permission check refused it.
- **Branch protection on master:** prod-infra.md §6 has the payload.
- **A real GitHub App** (staging) for a live install, bind and webhook run, plus `ZENITH_PLATFORM_ORIGIN`.
- **Production Supabase** keys and site URL. Without them the server refuses to boot.
- **The production `age` backup identity**, generated offline, and an offsite bucket.
- **Image digests:** merge PR #60, run its image workflows, and pin the digests.
- **`docs/build/production/permissions.json`:** a person must re-approve this live-scope approval (expired 2026-11-23) before a live catalog refresh. Alternatively, set `ZENITH_COMPUTE_SNAPSHOT_FALLBACK=1` in production knowingly.
- **`ANTHROPIC_API_KEY`** on the execution worker, for model-assisted coding-agent runs.
- **Legacy database upgrade:** drain the old release, take a backup, run `scripts/platform/preflight-0066.ts`, then migrate with the printed `ZENITH_ALLOW_CONTRACT_MIGRATIONS` list.

## 7. Authorship (item 1): pending confirmation

The task asked for every commit authored or rewritten during the integration to be by Arnav Bule, with no AI trailers. That instruction reached this session relayed from the coordinator. Until the user confirms it here, existing authorship is unchanged. This command, dry-run on a throwaway clone, does the rewrite:

```bash
FILTER_BRANCH_SQUELCH_WARNING=1 git filter-branch -f \
  --env-filter '
    if [ "$GIT_AUTHOR_EMAIL" = "noreply@anthropic.com" ]; then export GIT_AUTHOR_NAME="Arnav Bule" GIT_AUTHOR_EMAIL="arnav.bule05@gmail.com"; fi
    if [ "$GIT_COMMITTER_EMAIL" = "noreply@anthropic.com" ]; then export GIT_COMMITTER_NAME="Arnav Bule" GIT_COMMITTER_EMAIL="arnav.bule05@gmail.com"; fi' \
  --msg-filter 'sed -e "/^Co-Authored-By: Claude/d" -e "/^Claude-Session: /d"' \
  -- origin/master..integration/prod-2026-12-09
```

In the dry run:
- the final tree was identical;
- no `noreply@anthropic.com` author or Claude trailer remained;
- the 9 commits by `94260402+GODOSTROYER@users.noreply.github.com` kept their author.

It rewrites only the integration branch, never the `fix/*` branches.

## 8. Recommended PR split for landing on master

Land the work as **several PRs, in the merge order above**. The integration branch is the proof that they compose. Each PR should carry its share of the integration fixes from §2.

1. **`fix/prod-infra`**, plus the gate-manifest, live-scope and `restore.sh` fixes. Without these its own CI is red.
2. **`fix/auth-hardening`**, plus the `server-actions` D5 test.
   - Supabase migrations become 0030/0031 if PR #74 lands first, which is recommended; if this lands first, they stay 0028/0029 and PR #74 renumbers.
   - Merge this before anything that adds bearer route tests, because D4 needs `ZENITH_AGENT_CONTROL` in them.
3. **PR #74 / `fix/github-connect`.** Migrations 64–67 and Supabase 0028/0029.
4. **`fix/api-keys`**, as migration 0068, with the count bumps from `37f6f38`.
5. **`fix/analysis-ai`**, with the coding-agent and Source-page resolution from `bde995d`, `8f06550` and `40e3c5a`.
6. **PR #67 + `fix/cloud-catalog`**, with the demo-mode helper unification from `89f1d87` and the D4 `recommend-route` test fix.
7. **`fix/modes-deploy-cost`**, with the tier merge (`e5552b9`) and the VM price fix (`1ced356`).
8. **Integration items 7, 8, 9 and 10** (`e5552b9` part, `c217885`) can go in the PR where each first applies. Alternatively, land one final small "integration glue" PR.

**The single-PR alternative:** merging `integration/prod-2026-12-09` as one PR is faster and is what was verified end to end. It is a very large review: 7 branches and roughly 1,000 files (about 68k added lines, most of them screenshots, the price snapshot and fixtures).
