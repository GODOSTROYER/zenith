# Fix: github-connect (2026-12-09)

- Branch: `fix/github-connect`. It was created from `origin/revive/github-source` (PR #74, `755e0b8`) with `origin/master` (`06b9c0f`) merged in. The merge had no conflicts. Nothing was pushed to `revive/github-source`.
- Audit this answers: `docs/audit/2026-12-09/github-connect.md` on `audit/github-connect-2026-12-09`.
- Commits are authored as Arnav Bule.

## 1. PR #74 CI: made green by removing the orphaned edits

The edits below arrived in #74 without the code they expect. Each belongs to other work, so I restored master's version. I added nothing to `.github/`.

| File | Problem | Resolution |
|---|---|---|
| `eslint.config.mjs` | Required minimatch `11.0.4`, but the lockfile resolves the vendored `vendor/minimatch3-compat` shim, so eslint crashed on every file | Restored master's config. Master already patches minimatch through the shim. |
| `tests/ci/release-gates.test.ts` | Expected `ci.yml` "platform PostgreSQL16 clients" changes and an agent-control typecheck env | Restored master's version |
| `tests/ci/guest-file-write-gate.test.ts` | Called `owned_image_snapshot` / `assert_image_id_absent`, which don't exist in `scripts/ci/guest-pid1-fixtures.py` | Restored master's version |
| `tests/ci/dependency-remediation-next-lint.test.ts` | `import/no-internal-modules` matcher test tied to the minimatch 11.0.4 adapter | Restored master's version |
| `tests/ci/security-exceptions.test.ts` | Unrelated advisory-source tweak | Restored master's version |

Commit: `6cd8d36`.

## 2. Migrations 0064–0067

- **Final numbering on this branch: 0064, 0065, 0066, 0067** (the Supabase snapshot is `0029_platform_core.sql`).
  - `fix/api-keys` branched from master, where the last migration is 0063, so it will most likely also add a 0064.
  - **Whichever branch lands second renumbers** its migrations past the other's and re-emits `supabase/migrations/0029_platform_core.sql` with `npx tsx scripts/platform/emit-sql.ts`.
  - It must also update the checksum table in `DEPLOYING.md` and `compat.ts`.
- 0064, 0066 and 0067 remain contract migrations: drain old instances, then apply, with no rollback.
  - The rollout guide is the new `docs/platform/operations/GITHUB-SOURCE-MIGRATIONS.md`. It covers a backup before applying, drain-then-apply, and restore from backup in place of a rollback.
- **0066 is now safe to run** (`src/lib/controlplane/db/migrations/0066_coding_agent_jsonb_shapes.ts`):
  - **Pre-flight report.**
    - `MIGRATION_0066_PREFLIGHT_SQL` is a read-only query. It lists each row 0066 would repair (`double_encoded`) or refuse (`malformed_json`, `not_object`, `spend_missing`, `spend_invalid`).
    - The migration runs the same query, so the report and the migration always agree.
    - CLI: `npx tsx scripts/platform/preflight-0066.ts [--json] [--url <postgres uri>]`. It runs in a READ ONLY transaction and exits 0 when clean, 2 when there are bad rows.
  - **Default behaviour.** The migration still aborts atomically, but the message now gives the count, example ids, the pre-flight command and the opt-in. The wrong "migration 62" text is fixed.
  - **Opt-in quarantine.**
    - Enable it with `zenith.migration_0066_bad_rows = 'quarantine'`: `ALTER DATABASE … SET` before `npm run migrate:platform`, or a session `SET` when applying via psql.
    - Bad rows are copied verbatim into `platform.coding_agent_runs_quarantine_0066` (row-level security on, service_role read-only), then deleted.
    - It refuses (23503) if any foreign key still references a bad run.
    - Any other value for the setting is refused with 22023.
  - The `compat.ts:107` checksum and `supabase/migrations/0029_platform_core.sql` were regenerated.
  - **Someone needs to confirm** that the existing approval reference for 66 in `compat.ts` still covers the changed SQL.
- Tests: `tests/migrations/0066-quarantine.test.ts` seeds valid, double-encoded, malformed-string, array, missing-spend, negative, fractional and unsafe-integer rows. It covers:
  - the pre-flight report matches exactly;
  - the default run aborts atomically;
  - an invalid opt-in value is refused;
  - quarantine moves only the bad rows and keeps the good ones;
  - re-runs are no-ops;
  - the foreign-key refusal;
  - the CLI exit codes.

  It runs 7 tests on PGlite and 13 with Postgres; the agent also ran it on a scratch PostgreSQL 16.15. The existing 0066 tests in `tests/controlplane/migrations.test.ts` pass unchanged.

Commit: `f533751`.

## 3. Ported audit fixes

Cherry-picked from `95d6247`, with the conflict in `app.ts` resolved.
- `src/lib/sources/github/app.ts`: the OAuth code exchange sends `Accept: application/json`. GitHub API calls keep `application/vnd.github+json`.
- `src/lib/analysis/github.ts`: the codeload redirect follower refuses userinfo and ports.
- `src/lib/secrets/index.ts`: `unseal()` requires a 12-byte IV and a 16-byte GCM tag.

Tests: `tests/sources/github-app.test.ts`, `tests/analysis/snapshot.test.ts`, `tests/secrets/unseal-tag.test.ts`. Commit: `869ae4f`.

## 4. Bugs

| Bug | Fix | Tests |
|---|---|---|
| Install enabled with no App, generic 503 | `source-panel.tsx:90` holds a loading / configured / unconfigured / unknown state. The connect buttons stay disabled until the App is configured. A "GitHub App not configured" callout (`:38`) names the setup doc and the variables. `binding/route.ts` POST now returns "The GitHub App is not configured on this Zenith server." The public-repo picker keeps working. | `tests/platform-ui/source-panel-unconfigured.test.tsx`; E2E shot 01 |
| Legacy callback revoke form with 2+ repos | `callback/route.ts:28-37` renders one revoke form per binding, each with its `bindingId` and version (up to 100, then a link). A POST without `bindingId` gets 400 with a clear message when several bindings exist. | `tests/sources/github-callback.test.ts` (0, 1 and 2+ bindings, with and without `bindingId`) |
| User OAuth token not revoked | `app.ts:173` `revokeUserToken` sends `DELETE /applications/{client_id}/token` (Basic client credentials) in `finally` after verify (`:219`) and after discovery (`:252`). It is bounded, errors are swallowed and nothing is logged, and it never changes the bind outcome. | `tests/sources/github-oauth-revoke.test.ts` (15); E2E mock log shows 2 revokes |
| 200 MiB `gunzipSync` on the request thread | `snapshot.ts:414` `decompressedChunks` streams through `zlib.createGunzip()` (libuv threadpool). Tar entries are parsed incrementally, so there is no 200 MiB buffer. `snapshotFromTarball` (`:635`) is async and honours an abort signal. All caps and error codes are unchanged. | `tests/analysis/snapshot-gunzip.test.ts`: a 300 MiB bomb is stopped between 200 and 204 MiB; a 1 ms timer stays under 200 ms gaps during a 180 MiB inflate; abort; parity with the old output |
| Webhook secret file with a trailing newline → 503 | `webhook.ts`: trailing CR/LF is stripped before the length, printability and HMAC checks. All custody checks are unchanged. | `tests/sources/github-webhook.test.ts`: `\n`, `\r\n` and `\n\n` give 204 when correctly signed and 403 when wrong. Short, embedded-newline and space cases are still refused. |

Commits: `3fb73c2`, `8c2a719`, `b3e4ae3`.

## 5. Public repositories

- **Authenticated calls.** When the App is configured, public `api.github.com` reads use the App's client ID and secret (Basic), which gives a higher rate limit.
  - Code: `src/lib/sources/github/public-api.ts`, through `withGithubClientCredentials` (`app.ts:58`).
  - `codeload.github.com` never receives them.
  - If no client secret is configured, calls stay anonymous.
- **Cache.** `src/lib/sources/github/resolution-cache.ts` holds repository metadata for 5 minutes, branch and tag commits for 30 seconds, and full commit SHAs for 5 minutes, with at most 500 entries.
  - The key is the workspace, the access kind, owner/repo and the exact binding version.
  - The binding, state and revocation checks in `runtime.ts` still run on a cache hit, and refusals are never cached.
  - Coding-agent run pages (`createRunSourceAccessChecker`), inspections and source bundles share it.
- **Retry.** `src/lib/sources/github/retry.ts` makes up to 3 attempts on network errors, 5xx, 429 and 403 with `x-ratelimit-remaining: 0`.
  - Backoff is exponential with jitter. `Retry-After` and `x-ratelimit-reset` are honoured for waits up to 10 s; a longer wait is reported to the user instead of slept.
  - Other 4xx responses are never retried. Retries stop when the abort signal fires.
- **Distinct errors.** `GithubSourceError` carries a reason: `not_found`, `no_access`, `rate_limited` or `too_large` (`types.ts`).
  - `githubErrorResponse` (`_lib/json.ts:31`) maps them to 404, 403, 429 (with `Retry-After`) and 413, with readable messages.
  - Each also carries a machine-readable `error.code` for the Source page classifier on `fix/analysis-ai`: `repo_not_found`, `repo_private`, `rate_limited` and `repo_too_large`. A plain GitHub outage now answers 503 with `github_unavailable` instead of a bare 503 (`_lib/json.ts`).
  - They are shown in `repository-picker.tsx`, on the project repository page and in the coding-agent API (`_lib/coding-agent.ts:49`).
  - GitHub returns 404 for a private repository to an anonymous caller, so that case reads "could not find …; if the repository is private, install the Zenith GitHub App" (E2E shot 04).
- Tests: `tests/sources/github-public-repositories.test.ts` (24).

Commit: `d847665`.

## 6. D6: same repository in several workspaces

Binding is still allowed in more than one workspace. Each binding now has to be backed by its own installation access proof.
- `app.ts:158` `userInstallation`: the signed-in user's token must list the installation (`GET /user/installations`, at most 10 pages, with a matching `app_id`). Otherwise the bind is refused before any installation token is minted.
- Store queries are scoped by `workspace_id`.

`tests/sources/github-d6-multi-workspace.test.ts` (PGlite, real route) covers:
- two workspaces bind the same repository through separate proofs;
- a user without installation access gets 403;
- workspace B cannot use or revoke A's binding;
- revoking A leaves B intact;
- an `installation.deleted` webhook revokes both.

## 7. Configuration and docs

- Settings added: `ZENITH_GITHUB_APP_ID`, `_PRIVATE_KEY_FILE`, `_CLIENT_ID`, `_CLIENT_SECRET_FILE`, `_WEBHOOK_SECRET_FILE` and `ZENITH_PLATFORM_ORIGIN`. Secrets are file paths only.
- Where:
  - `.env.local.example:237-276`
  - `docker-compose.yml:82-94` (commented bind mount)
  - `Dockerfile:69-81` (comments)
  - `deploy/k8s/zenith-api.yaml:4-16` and `deploy/k8s/zenith-execution-worker.yaml:5-9` (comments)
  - `deploy/self-hosted/compose.yml:3-6` (comment)
- New guide `docs/platform/operations/GITHUB-APP-SETUP.md` covers:
  - App permissions: Contents read-only only.
  - Callback and setup URL `https://<origin>/api/platform/v1/github/callback`, with "Redirect on update" on.
  - Webhook URL `https://<origin>/api/platform/v1/github/webhook`.
  - OAuth-during-install off.
  - The exact events the code handles, key and secret file placement with modes, `npm run doctor`, and troubleshooting.
- Linked from the operations `README.md`, `BUILDS.md`, `DEPLOYING.md` and `GITHUB-WEBHOOKS.md`. `LIMITATIONS.md` was corrected.
- `npm run doctor` now checks the GitHub App configuration (`scripts/doctor-github.ts`, wired in `scripts/doctor.ts`). It reads only file metadata, never contents. Tested in `tests/scripts/doctor-github.test.ts`.

## 8. Browser E2E (local production build, mocked GitHub, no github.com egress)

- **Setup.**
  - Build: `next build` (production build).
  - Data: PGlite plus the file store, seeded with `scripts/seed.ts`.
  - Auth: a local fake Supabase Auth issuing AAL2 sessions, so the MFA step-up passes.
  - GitHub HTTP is mocked by `mock-github.cjs`, loaded through `NODE_OPTIONS=--require`.
- **Egress blocked.**
  - Chromium runs behind a dead proxy (`127.0.0.1:9`) that bypasses only localhost.
  - Every github.com navigation is answered by a local "LOCAL E2E STUB, not github.com" page. Results record 3 non-localhost requests, all github.com, all stubbed.
- Scripts and raw results: `docs/fixes/2026-12-09/github-connect-e2e/`.
- Screenshots: `docs/fixes/2026-12-09/shots/github-connect/`, real and unedited, at deviceScaleFactor 2.

| # | Step | Result |
|---|---|---|
| 01 | Source page, App not configured | Callout shown, Connect disabled |
| 02 | Public repo inspect without App | 200, commit resolved, Dockerfile detected |
| 03 | Missing public repo | 404, "GitHub could not find e2e-org/does-not-exist…" |
| 04 | Private repo requested as public | 404 with the install-App hint |
| 10 | Source page, App configured | Connect enabled |
| 11 | Public inspect with App | 200; the mock log shows 4 `api.github.com/repos` calls with client Basic auth |
| 12–13 | **Install**: GitHub App install page, then OAuth authorize (PKCE S256) | Stubbed GitHub pages |
| 14 | **List repos** from the installation | private-app and public-app listed |
| 15 | Repository connected | Binding for `e2e-org/private-app`, installation 4242 |
| 16–17 | **Pick a branch** (`develop`), inspect | 200 |
| 18–19 | **Attach to project** atlas at `develop` (and after reload) | 200, `ref: develop` |
| 20 | **Sync** (Verify access) | 200, `connected` |
| 21–22 | **Disconnect** (confirm, then revoked) | 200, `revoked`; the project shows it needs reconnection |

- Mock log summary for the App phase: 2 user-token revokes and 1 `/user/installations` proof.

## Verification commands

```bash
npx tsc --noEmit                      # exit 0
npx eslint .                          # 0 errors (3 pre-existing warnings in vendor/opa-wasm)
for i in 1 2 3; do ZENITH_FAST=1 node scripts/ci/run-gate.mjs core --run --step unit --shard $i/3; done
npx vitest run tests/ci               # includes release-gates
npx vitest run tests/sources tests/analysis tests/coding-agent tests/migrations tests/platform-ui/source-panel-unconfigured.test.tsx tests/scripts/doctor-github.test.ts
# E2E: see docs/fixes/2026-12-09/github-connect-e2e/ (env.sh, start.sh noapp|app, e2e.cjs noapp|app http://localhost:3401)
```

Results on this sandbox:
- **tsc:** passes.
- **lint:** 0 errors.
- **Unit shards:** 26,059 tests passed. 10 failed, and all of them are environment-only. I re-ran each on master `06b9c0f` in this sandbox, where they fail the same way, except the one that depends on the Node patch version.
  - `tests/acceptance/default-stack-shutdown-diagnostics.test.ts` (4) and `tests/deploy/default-stack-j4.test.ts` (3): `requires-unprivileged-host-user`, because the sandbox runs as root.
  - `tests/ci/guest-file-write-gate.test.ts` (1): fails on master here too.
  - `tests/machines/ssm-documents.test.ts` (1): fails on master here too (getent).
  - `tests/hosted/build/recipe-worker-child-compatibility.test.ts` (1): requires Node 22.23.3; the sandbox has 22.23.5.
- **tests/ci** (release-gates included): passes apart from the environment failure above. One `tests/ci/packaged-workers.test.ts` failure under load passed when re-run alone.

## Still open

- **Live GitHub.** Nothing has been run against real GitHub. Register a staging App and run install → bind → inspect private → webhook revoke once. That would also confirm the `Accept` fix and the token-revoke endpoint.
- **Kubernetes manifests** only document the settings.
  - The server requires secret files owned by the service uid with mode 0600. A plain Secret volume gives root-owned files reached through symlinks, so the server would refuse them.
  - A root init container that copies the files into place is documented in `GITHUB-APP-SETUP.md` but has not been run on a cluster.
  - It is not in the manifests because `scripts/deploy/pin-digests.mjs` allows exactly one `image:` per manifest.
- **Self-hosted installer** (`scripts/deploy/installation.mjs`) rejects unknown settings, so `deploy/self-hosted` only carries a comment.
- **An empty `ZENITH_PLATFORM_ORIGIN` breaks other areas.** `mfa.ts:20`, `public-origin.ts:15`, `waitlist/http.ts:18` and `teardown-session.ts:20` use `??`, so an empty value counts as set but malformed. These belong to the auth area. The template leaves the variable commented out.
- Not done here:
  - a push-webhook-driven re-sync (only manual "Verify access" exists);
  - pruning of webhook receipts;
  - the demo-mode MFA behaviour for GitHub connect (auth area, D2);
  - the `??` bug in `supabase/env.ts:11` (auth area).
- `tests/migrations/0066-quarantine.test.ts` is outside the Postgres CI lane, because `tests/controlplane` changes the frozen lane counts in `tests/ci/platform-coverage.test.ts`. Its Postgres cases run only where a Postgres URL is set.

## Credentials and user actions still needed

- A GitHub App, set up as in `GITHUB-APP-SETUP.md`: App ID, private key PEM, client ID, client secret and webhook secret. Place them as files with the stated modes, and set `ZENITH_PLATFORM_ORIGIN` to the exact public origin.
- `ZENITH_SECRET_KEY` and Supabase Auth with TOTP for the admin who connects repositories.
- Before deploy:
  - take a production backup;
  - run `scripts/platform/preflight-0066.ts`;
  - decide between abort and quarantine;
  - drain old instances;
  - run `npm run migrate:platform`.

## Shared files touched (for integration)

- **Migrations:**
  - `src/lib/controlplane/db/migrations/0064_*`–`0067_*` (from #74; 0066 rewritten)
  - `src/lib/controlplane/db/compat.ts`
  - `supabase/migrations/0029_platform_core.sql` (generated)
  - `docs/platform/operations/DEPLOYING.md` (checksum table)
- **Config:** `eslint.config.mjs`, restored to master's version (so no diff against master).
- **Not touched:** `package.json`, `package-lock.json`, `next.config.ts`, `middleware.ts`, `.github/`.
- **Other shared files:**
  - `.env.local.example`, `docker-compose.yml`, `Dockerfile`, `deploy/k8s/*`, `deploy/self-hosted/compose.yml`
  - `scripts/doctor.ts`
  - `docs/platform/operations/README.md`
  - `tests/docs/operator-docs.test.ts`
  - `src/app/api/platform/v1/_lib/coding-agent.ts` (one line)
- The rest of the PR #74 diff (59 files from the master merge, plus #74's own feature files) is unchanged except where listed above.
