# Audit: github-connect: adding a GitHub repository (2026-12-09)

- Master audited at `06b9c0f`. PR #74 (`revive/github-source`) audited at `755e0b8`.
- Branch: `audit/github-connect-2026-12-09`.
- Screenshots: `shots/github-connect/` (64 real Chromium captures, unedited, at deviceScaleFactor 2). Driver and mock scripts: `github-connect-scripts/`.
- Constraints: no GitHub App credentials existed and none were used. The sandbox proxy blocks `api.github.com` and `codeload.github.com` (403), so every GitHub HTTP call was mocked with a `fetch` preload (`mock-github.cjs`).
- Nothing here is evidence of behaviour against live GitHub.

## Verdict

| Flow | master | PR #74 |
|---|---|---|
| Add a public repo | **WORKS** with a mocked tarball; the input is `owner/name`, and full URLs are accepted on the service form. Real fetch blocked by the sandbox. | **WORKS**; also has a project page `/p/<slug>/repository` |
| GitHub App install → OAuth (PKCE) → bind | **WORKS** with mocks, including all CSRF and state negatives | **WORKS** |
| No App configured (UX) | **BROKEN (UX)**: the button is enabled and clicking it gives a generic 503 message (`master-14`) | **WORKS**: disabled, with an explanation (`pr74-10`, `pr74-14`) |
| Private repo access | **WORKS**: an installation token is minted on each use with `contents:read` on one repo, and is never persisted | **WORKS**; also revokes proof-only tokens |
| Repo listing / branch selection | **MISSING**: `/discovery`, `/branches` and `/binding/sync` all return 404, and the ref is free text | **WORKS** (`pr74-39`, `-40`, `-41`) |
| Multiple repos per workspace | **MISSING**: one binding per workspace (PK `workspace_id`, `migrations/0006_github_sources.ts:12`) | **WORKS** (migration 0064) |
| Webhook signature verification | **WORKS**: valid → 204, wrong or missing → 403, oversize → 413, replay with the same body → 204, same delivery id with a different body → 409 | **WORKS** (same) |
| Re-sync | **MISSING**: no push webhook and no sync route; the ref is re-resolved on demand | **WORKS**: "Verify access" (`pr74-46`, `-47`) |
| Disconnect | **WORKS**: UI unbind plus the callback page revoke form (`master-40`…`43`) | **WORKS** in the UI; **BROKEN (minor)**: the callback-page revoke form is gone once a workspace has 2+ repos (`pr74-51`) |
| Auth-off demo mode | **PROD-BLOCKER for demos only**: every GitHub write returns 503 "MFA could not be verified", because step-up needs Supabase plus TOTP | same |
| Tested against live GitHub | **PROD-BLOCKER**: never; the live tests are skipped | same |
| CI | green | **RED**: 6 failing checks, see §PR #74 |

## Findings by severity

### PROD-BLOCKER
1. **No live GitHub evidence.**
   - Every install, OAuth, token, webhook and tarball path is verified only against mocks. The `*live*` and real-Postgres suites skip without credentials.
   - Before production: register a staging App and run the flow once against real GitHub.
2. **PR #74 cannot merge as-is.**
   - CI is red because the PR carries test and lint-config edits whose code isn't in the PR (details below).
   - Three of its migrations are "contract" migrations: they need a drain-then-apply rollout and cannot be rolled back.
3. **Operator setup is undocumented in the templates.**
   - None of the `ZENITH_GITHUB_APP_*` variables appear in `.env.local.example`, `docker-compose.yml`, `Dockerfile` or `deploy/`.
   - They are documented only in `docs/platform/operations/BUILDS.md:36-90`, `GITHUB-WEBHOOKS.md` and `DEPLOYING.md:438-448`. See the credentials checklist below.
4. **Auth-off demo mode cannot connect GitHub at all.**
   - Cause: `src/lib/auth/mfa-routes.ts` `requireStepUp` throws 503 when `!isSupabaseConfigured()`.
   - Correct for production, but the user journey (sign up → add repo) needs a real Supabase project with TOTP enrolled. In the demo, the user sees an enabled button that fails (`master-05`, `-06`).

### BROKEN
5. **Master UX with no App configured.**
   - `GET /binding` returns `appConfigured:false`, yet `src/app/(product)/platform/source/source-panel.tsx` keeps "Install and bind repository" enabled.
   - Clicking it shows "The action could not be confirmed…" (`master-14`). PR #74 fixes this.
6. **Webhook secret-file custody turns every delivery into a 503.**
   - Triggers: a trailing newline (what `echo > file` produces), fewer than 32 bytes, or a parent directory that is not `0700`.
   - It returns 503 even for wrongly signed deliveries (`src/lib/sources/github/webhook.ts` `webhookSecret()`).
   - This is documented (`GITHUB-WEBHOOKS.md:9`), but the client-secret file is `.trim()`ed (`app.ts:126`), so the two files behave inconsistently. Make them consistent, or log a startup diagnostic.
7. **PR #74 legacy revoke form.**
   - `callback/route.ts:102-105` shows no revoke form once a workspace has 2+ bindings, and a POST without `bindingId` returns 409.
8. **Empty `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` silently disables auth.**
   - Cause: `src/lib/supabase/env.ts:11` uses `??`, so an empty string shadows a valid anon key. Found during setup; this belongs to the auth area.

### Fixed on this branch (commit `95d6247d`, with tests)
9. **OAuth code exchange `Accept` header** (`src/lib/sources/github/app.ts:90`).
   - It sent `application/vnd.github+json` to `github.com/login/oauth/access_token`. GitHub documents JSON output there only for `Accept: application/json` (its default is form-encoded). With any other body, `JSON.parse` would make every live bind fail with 503, and the mocks would hide it. This is unverified live, so the fix is precautionary.
   - Now `application/json` for the OAuth call. Test: `tests/sources/github-app.test.ts`.
10. **Codeload redirect follower** (`src/lib/analysis/github.ts:104`).
    - It accepted `https://user:pw@codeload.github.com/…` and non-443 ports, and the bearer token is attached for any hop whose hostname is `codeload.github.com`.
    - Now refuses userinfo and ports. Test: `tests/analysis/snapshot.test.ts`.
11. **`unseal()` truncated-tag check** (`src/lib/secrets/index.ts:182`).
    - It accepted a truncated 4-byte GCM tag; the keyring `open()` already required 16 bytes.
    - Now requires a 12-byte IV and a 16-byte tag (`authTagLength: 16`). Test: `tests/secrets/unseal-tag.test.ts`, which fails without the fix.

### Lower-severity and design notes
- **`redirect_uri` and origin.**
  - The origin comes from `ZENITH_PLATFORM_ORIGIN`, else `ZENITH_AGENT_ORIGIN`, else the request's own origin (`_lib/browser.ts:56`).
  - An inexact value (a trailing slash is enough) is silently ignored, and the origin then follows the Host header.
  - Not an open redirect: GitHub validates `redirect_uri` against the registered callback. Still, set `ZENITH_PLATFORM_ORIGIN` exactly.
- **Tarball decompression blocks the request thread.**
  - `gunzipSync` of up to 200 MiB runs on the request thread, and the codeload download ignores the caller's abort signal (`analysis/github.ts:80`, `inspect.ts`). This is a DoS risk under concurrency.
- **User OAuth token is not revoked after verification** (master and #74; `app.ts`). It remains valid at GitHub until it expires (~8 h).
- **Webhook receipt tables are never pruned.**
- **Same repo, several workspaces.** Any workspace admin whose GitHub account can read a repo in an existing installation can bind it to their own workspace.
  - Isolation itself holds: every store query is scoped by `workspace_id`, and webhooks revoke matching bindings across all workspaces.
- **PR #74 discovery sessions.** They are scoped to the user rather than the browser, and the session id travels in the URL (`callback/route.ts:70`). Low risk.
- **Doc drift.** `docs/LIMITATIONS.md:221` is out of date about the GitHub source's webhook and unbind support (per the code audit); both exist on master.

### Security checks that passed (WORKS)
- **State/CSRF**:
  - The state is hashed, expires after 10 minutes, is single-use, and is bound to the workspace, the user and a PKCE proof cookie. The cookie is `HttpOnly`, `SameSite=Lax`, `Path=/api/platform/v1/github/callback`, `Max-Age=600`, and `Secure` on https.
  - The authorize redirect carries `code_challenge_method=S256`, and the challenge equals the S256 of the cookie (`master-35`).
  - All negative cases were refused with 403: wrong state, replayed state, missing cookie, another session's cookie, `error=`, a bearer header, a cross-site Origin, a non-member user. Signed-out returns 401.
- **Token storage**:
  - GitHub tokens are never stored. A grep for the mock tokens `ghs_fake` / `gho_fake` across the file store, the PGlite database and the server logs finds nothing.
  - App secrets are read on demand from owner-only files and zeroed after use (`app.ts:24-49`).
- **Least privilege**: installation tokens are requested as `{repository_ids:[id], permissions:{contents:"read"}}`, and the response is checked to grant nothing more (`app.ts:152-156`). The OAuth login requests no `repo` scope.
- **Webhooks**: HMAC-SHA256 over the raw body with a timing-safe compare, checked before any parsing or SQL. Body cap 1 MiB. Replay deduplication on delivery id plus body hash. Uninstall, suspend and repository-removed events revoke the binding, and the repo is not served publicly afterwards.
- **SSRF**: the host allowlist is GitHub-owned hosts over https; owner, repo and ref are strictly validated. Redirects to `evil.example`, `http://`, `169.254.169.254` and redirect loops are refused. `src/lib/importers` and `src/lib/connections` make no outbound fetches.
- **Malicious tarballs**:
  - Caps: 50 MiB compressed, 200 MiB decompressed (a 300 MiB gzip bomb was stopped), 1 MiB per file, 20k entries.
  - Symlinks, hardlinks, devices, `../` paths and absolute paths are skipped.
- **Encryption at rest**: `src/lib/secrets` uses AES-256-GCM with workspace and ref as AAD and keys from `ZENITH_SECRET_KEY`, with keyring rotation and rewrap (`rewrap.ts`, `keycustody/`). GitHub material does not pass through it, because none is stored.

## PR #74 (`revive/github-source`)

**What it adds:**
- GitHub sign-in through the Supabase GitHub provider (`docs/github-auth.md`, `supabase/migrations/0028`).
- Multi-repository grants (0064).
- Discovery, branches, sync, project-source and multi-binding routes.
- `src/components/sources/repository-picker.tsx`.
- A per-project repository page.
- Coding-agent (Gimbal) source analysis with redaction and per-workspace limits: 3 concurrent runs, $20/day, 7-day payload expiry. The limits are not admin-configurable.

**Why CI is red.** The 6 failures are `verify-unit (1)`, `verify-unit (2)` and `verify` on each of 2 runs; master is green.
- `tests/ci/release-gates.test.ts:1306-1355` expects `ci.yml` changes that are not in the PR (it touches no file under `.github/`).
- `tests/ci/guest-file-write-gate.test.ts:1359` calls `owned_image_snapshot` / `assert_image_id_absent`, which don't exist in `scripts/ci/guest-pid1-fixtures.py`.
- `tests/ci/dependency-remediation-next-lint.test.ts`: the PR's `eslint.config.mjs:16-19` requires minimatch 11.0.4, but the PR's lockfile has 11.0.3 (master has 11.0.10). **`eslint` crashes on every file.** CI's Lint step was skipped, so this is currently hidden.

**Merge feasibility.** `git merge origin/master` into a local copy merges with no conflicts (59 files). Nothing was pushed.
- `tsc --noEmit` passes on both the PR head and the merge.
- Vitest (sources, coding-agent, platform-ui, waitlist, migrations, ci): identical on head and merge, 4 failed / 2658 passed. Three failures are the CI ones above; one also fails on master in this sandbox (environmental).

**Migrations.**
- **Numbering**: no clash. Master ends at controlplane `0063` and supabase `0027`; the PR adds 0064–0067 and supabase 0028/0029.
- **`0029_platform_core.sql`**: a generated cumulative snapshot. Re-emitting it after the merge gives no diff. If master lands its own 0064+ first, everything must be renumbered and re-emitted.
- **0064, 0066 and 0067 are contract migrations** (`compat.ts:100-115`): drain old app instances before applying them. None can be rolled back.
- **0064**: swaps the primary key on GitHub bindings and events, and fully rewrites both tables (both are small).
- **0065**: fully rewrites `coding_agent_runs` because of a `clock_timestamp()` NOT NULL default.
- **0066**: scans every run and aborts on any malformed legacy row, so dry-run it on a production copy. Its error text wrongly says "migration 62".

**Readiness.** The feature code is solid, but it is not production-ready until:
1. The stray CI test and eslint edits are dropped (or the matching workflow, fixtures and minimatch bump are added), and CI is re-run so Lint actually runs.
2. The rollout plan and the 0066 dry run are done.
3. The user OAuth token is revoked after use.
4. The legacy callback form is fixed or removed.
5. It is tested once against a real staging App.

## GitHub credentials and settings the user must create for production

Create a **GitHub App** (in an org or personal account) with:

| Setting | Value |
|---|---|
| Callback URL | `https://<origin>/api/platform/v1/github/callback` |
| Setup URL | the same callback URL, with "Redirect on update" **on** |
| "Request user authorization (OAuth) during installation" | **off** (the code runs OAuth itself, with PKCE) |
| Webhook URL | `https://<origin>/api/platform/v1/github/webhook`, content type JSON, with a high-entropy secret |
| Repository permissions | **Contents: Read-only** (Metadata: Read is implied). Nothing else. |
| Events | Installation, Installation repositories (removal/suspension revoke bindings) |

Configure Zenith (environment variable names; files hold the secrets, the environment holds only absolute paths):

| Variable | Host | Contents |
|---|---|---|
| `ZENITH_GITHUB_APP_ID` | web + worker | numeric App ID |
| `ZENITH_GITHUB_APP_PRIVATE_KEY_FILE` | web + worker | path to the App's RSA PEM (≥2048-bit), file `0600`, owned by the service user, single link |
| `ZENITH_GITHUB_APP_CLIENT_ID` | web | the App's OAuth client ID (`Iv1…`) |
| `ZENITH_GITHUB_APP_CLIENT_SECRET_FILE` | web | path to the client secret file (`0600`) |
| `ZENITH_GITHUB_APP_WEBHOOK_SECRET_FILE` | web | path to the webhook secret: 32–4096 printable bytes, **no trailing newline**, mode `0400`/`0600`, in a `0700` directory |
| `ZENITH_PLATFORM_ORIGIN` | web | exact public origin, e.g. `https://zenith.example.com` (no trailing slash) |
| `ZENITH_SECRET_KEY` | web + worker | vault key (not GitHub-specific, but required in production) |
| Supabase Auth + TOTP | web | required: GitHub writes need an admin with an MFA step-up |
| (PR #74 sign-in) Supabase GitHub OAuth provider | Supabase dashboard | a **separate** GitHub OAuth App for login, `NEXT_PUBLIC_SUPABASE_OAUTH_PROVIDERS=google,github`, and supabase migration 0028 applied |

Then run `npm run migrate:platform`.

## Reproduce

```bash
# unit/security suites (master)
npx vitest run tests/sources tests/analysis tests/secrets tests/keycustody tests/importers \
  tests/platform/source-bundle-github.test.ts
# browser E2E: see github-connect-scripts/ (env.sh, start.sh, run.cjs, mock-github.cjs, fake-gotrue.cjs).
# The scripts expect S=<scratch dir> (edit the path at the top) with secrets/ (0700) holding
# app-key.pem (openssl genrsa 2048), client-secret and webhook-secret (no newline), all 0600.
source env.sh master && npx tsx scripts/seed.ts && npx next build      # demo (auth-off) mode
./start.sh master noapp & node run.cjs master demo-noapp http://localhost:3401
node fake-gotrue.cjs 54399 &                                         # local fake Supabase Auth (AAL2/TOTP)
ZE2E_AUTH=1 source env.sh master && npx tsx scripts/seed.ts && npx next build
./start.sh master noapp & node run.cjs master noapp http://localhost:3401   # then stop the server
./start.sh master app   & node run.cjs master app   http://localhost:3401   # fake App + mocked GitHub
# PR #74: git worktree add ../pr74-head origin/revive/github-source; repeat with label pr74, port 3402,
#         then node project-attach.cjs http://localhost:3402
# PR #74 merge check: git worktree add ../pr74-merge origin/revive/github-source && cd ../pr74-merge &&
#   git merge origin/master && npx tsc --noEmit && npx vitest run tests/sources tests/coding-agent tests/ci ...
```

Process note: in the first master run with the fake App, Chromium followed server 303s to real `github.com`. These were unauthenticated GETs with a fake state and `client_id=Iv1.fake`, and no credentials. The screenshots from that run were deleted, and the run was repeated with all non-localhost browser traffic blocked.

## Remaining for production, in priority order

1. Register a staging GitHub App and run install → bind → inspect private → webhook revoke once against real GitHub (it confirms fix #9).
2. Clean up and land PR #74: drop or complete the CI/eslint edits; plan a drain-then-apply rollout for 0064/0066/0067; dry-run 0066 on a production copy; fix the legacy revoke form; revoke the user OAuth token after verification.
3. Add the `ZENITH_GITHUB_APP_*` and `ZENITH_PLATFORM_ORIGIN` variables to `.env.local.example`, the deploy manifests and `npm run doctor`. Make the webhook-secret newline handling consistent, or diagnose it at startup.
4. Move tarball gunzip off the request thread (or stream it with a cap) and honour the caller's abort signal.
5. Add a push-webhook-driven re-sync (PR #74 only has manual "Verify access") and a retention job for webhook receipts.
6. Decide whether one installation's repo may be bound by several workspaces (currently yes) or only with a GitHub-org-admin assertion.
7. Demo mode: either allow GitHub connect without MFA when auth is off, or disable the controls with an explanation.
8. Fix `LIMITATIONS.md:221` and the `??` bug in `supabase/env.ts:11` (auth area).
