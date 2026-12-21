# Fix report: auth-hardening (2026-12-09)

- **Branch:** `fix/auth-hardening`, from master `06b9c0f`.
- **Source audits:** `docs/audit/2026-12-09/auth-accounts.md` (branch `claude/audit-auth-accounts-2026-12-09`) and `prod-readiness-e2e.md` (branch `claude/audit-prod-readiness-e2e`).

Every item below was verified live:

- against a real local Supabase (`npx supabase start`, all 29 migrations, Mailpit);
- on a production `next build && next start` (`ZENITH_STORE=postgres`);
- driven in headless Chromium with Playwright and with curl.

Screenshots are in `shots/auth-hardening/`. They are real and unedited.

## 1. What was fixed

### D1: fail closed without Supabase (audit C1 / prod PROD-BLOCKER 1)

**Before:** with no keys, every caller was the `local` admin.

**Now:**

- **Flag and mode.**
  - `src/lib/supabase/env.ts:42` `isDemoMode()` reads `ZENITH_DEMO_MODE`: `"1"` turns demo on, `"0"` forces it off.
  - With the flag unset, demo is implied only under vitest (`NODE_ENV=test`). `next dev` and `next start` never run with that `NODE_ENV`.
  - `env.ts:62` `authMode()` returns `supabase | demo | unconfigured`.
- **Middleware.** `src/lib/supabase/middleware.ts:39` `refuseUnconfigured()`:
  - `/api/*` → 503 JSON with a `fix`;
  - pages → a 503 HTML page;
  - only `/favicon.ico` and `/robots.txt` pass;
  - `/api/me`, the Docker HEALTHCHECK, is refused too, so an unconfigured container reports **unhealthy**.
- **Actor and roles.**
  - `src/lib/server/actor.ts:79,88`: `refuseIfAuthUnconfigured()` runs before any demo actor is returned.
  - `workspaceRole` gives `local` admin only when `demoAuthActive()`.
  - The same "no keys means admin" pattern is closed in:
    - `src/lib/server/workspace.ts`;
    - `src/lib/server/workspace-sharing.ts`;
    - `src/lib/capabilities/product-adapters.ts`;
    - `src/lib/capabilities/current-product-roles.ts`;
    - `src/app/api/platform/v1/_lib/browser.ts`;
    - `src/app/api/platform/v1/_lib/principal.ts`;
    - `src/app/(product)/platform/_lib/loaders.ts`.
  - `src/lib/server/request.ts`: `prefetch` loads no snapshot for an unconfigured, non-demo request.
- **Boot check.**
  - `src/instrumentation.ts`: `register()`, on the nodejs runtime, outside the build phase.
  - It calls `src/lib/server/auth-boot.ts:43` `authBootVerdict()`. Under `NODE_ENV=production` with no keys and no flag, the server logs `REFUSING TO START` and exits 1.
  - Production with the flag logs a multi-line WARNING.
- **Banner.**
  - `src/components/auth/demo-mode-banner.tsx`, rendered at `src/app/layout.tsx:44`.
  - It is read per request and shown whenever demo auth is live.
- **Docs, deploy files and scripts.**
  - `docs/RUNNING.md` has a new section, "Authentication is required: Supabase keys, or explicit demo mode".
  - `.env.local.example` drops the false "every value is optional" claim and documents the flag.
  - `Dockerfile` and `docker-compose.yml` comments: compose passes `ZENITH_DEMO_MODE` through, empty by default.
  - New `npm run dev:demo` / `start:demo` scripts, via `scripts/demo-mode.mjs`.
  - `scripts/theme-browser.ts` (`npm run test:themes`, keyless `next start`) now sets the flag.
  - `scripts/doctor.ts` and `scripts/setup.ts` report and suggest the flag.
  - No other script, workflow or e2e config starts a keyless server.

- **Live (keyless production build, separate worktree):**
  - `next start` with no keys and no flag → `REFUSING TO START … ZENITH_DEMO_MODE is not 1`, exit 1 (`shots/…/d1-refuse-to-start.log`).
  - The Docker entrypoint `node .next/standalone/server.js` also exits 1.
  - With `ZENITH_DEMO_MODE=1`, the server logs `WARNING: ZENITH IS RUNNING IN DEMO MODE UNDER NODE_ENV=production…` and the red banner shows on `/` and `/overview` (`d1-demo-banner-landing.png`, `d1-demo-banner-overview.png`).

### Item 2: session security (audit C2, H4)

**Cookies.** `src/lib/supabase/cookies.ts`.

- **Lifetime.** `SESSION_COOKIE_MAX_AGE` is 7 days (line 98). Every refresh re-issues it, so it slides with activity.
  - `@supabase/ssr` 0.12.5 ignores `cookieOptions.maxAge` and always writes 400 days. The lifetime is therefore enforced in our own `setAll` / `sessionCookieWrite()`, and in a `document.cookie` adapter for the browser client.
- **Secure.** `cookieSecure()` (line 152) sets Secure under `NODE_ENV=production` when the configured site origin (or the request / `x-forwarded-proto`) is https.
  - A production build on `http://localhost` stays usable.
  - Live result (http://localhost): `sb-127-auth-token` has `sameSite=Lax` and expires in **7.0 days**. In the audit it was 400 days.
- **httpOnly: trade-off.**
  - `sb-*-auth-token` **cannot** be httpOnly. The browser Supabase client reads the session from `document.cookie`, and it is used by:
    - the auth form;
    - MFA enrol/challenge;
    - the account profile and identities pages;
    - the admin entry.
  - An httpOnly copy also could not be overwritten by later browser refreshes or sign-outs, which would silently break sessions.
  - Residual risk: XSS could read the refresh token.
  - Mitigations:
    - the nonce CSP, which blocks injected scripts;
    - the 7-day lifetime;
    - server-side revocation;
    - MFA step-up on trust actions.
  - Server-written per-flow PKCE verifiers (`<key>-flow-<id>-code-verifier` from `/api/account/identities/link`) **are** httpOnly.
- Used by `client.ts`, `server.ts`, `route.ts` and the middleware's `createServerClient`.

**HSTS and CSP.**

- **HSTS.** `src/middleware.ts` adds `Strict-Transport-Security: max-age=63072000` in production.
  - No `includeSubDomains`: hosted apps live on subdomains.
  - Browsers ignore HSTS on plain http.
- **CSP.** A per-request **nonce** CSP from `src/lib/security/csp.ts:53`, set by `src/middleware.ts:23` on both the request and the response:

  ```
  default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'unsafe-inline';
  img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' <supabase origin>;
  frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'
  ```

  - `upgrade-insecure-requests` is added only for https requests.
  - `'unsafe-eval'` is added in dev only.
- **What the CSP required.**
  - Every page now renders dynamically: the root layout calls `headers()`, and `src/app/page.tsx` changed from `force-static` to `force-dynamic`. A static page cannot carry a nonce.
  - `src/components/security/csp-client-setup.tsx` sets zod `jitless`. Its `Function("")` probe otherwise filed a violation on every page.
- **Hosted apps** are rewritten before the CSP code and keep the gateway's own policy (tested).
- **Result:** 0 CSP violations and 0 console errors on a production build across `/` (landing + Gimbal), `/overview`, `/platform` and 4 `/platform/*` pages, the system map (`/p/<slug>`), the navigator, `/login`, `/account` and `/gimbal` (`shots/…/csp-*.png`).

**Revocation on sign-out.**

- `src/app/auth/signout/route.ts` deletes the GoTrue session (global `signOut()`).
- `recordSignOut()` (line 59) records:
  - the JWT `session_id`, until `exp`;
  - a per-user cutoff (`user:<sub>`), for the other sessions the global sign-out killed.
- **Store** (`src/lib/auth/session-revocation.ts`):
  - Postgres: `public.revoked_sessions`, migration `supabase/migrations/0029_revoked_sessions.sql`, with RLS on and service_role only;
  - file store: `revoked-sessions.json`.
  - An unreadable store fails closed.
- **Where revocation is checked:**
  - `sessionFromRequest()` (`src/lib/supabase/route.ts:27`) treats a revoked session as signed out. This covers `route()`, `/api/me` and the waitlist gate.
  - `getSessionUser()` (server components) applies the same check.
  - `confirmLiveSession()` (`src/lib/server/request.ts:149`) runs on privileged routes and every non-GET `/api` call. It asks GoTrue (`getUser()`), and `session_not_found` gives 401.
- "Sign out everywhere" (`src/app/api/account/sessions/route.ts`) records the cutoff too.
- **Live result:**
  - Eve's pre-sign-out cookie, replayed afterwards: `/api/me` → `signedIn:false`, and `GET /api/workspace/invitations` → **401**.
  - In the audit the replayed cookie still read as `signedIn:true` and Eve's project returned 200.

### D5: member rows bind by user id only (audit H2)

- **Matching by id only.**
  - `src/lib/server/membership.ts`: `joinTarget` and `ensureMember` match by `id` only.
  - The block that rewrote `member.id` and `ws.ownerId` on an email match is gone.
  - `src/lib/db/pg/core.ts:60` loads member rows by `eq("id", user.id)`; previously it matched id OR `email_normalized`.
  - The same email-match access paths are closed in `workspace.ts` `workspacesFor` and `account.ts` (export and deletion).
- **"Unbound legacy row".** `membership.ts:57`: a non-placeholder row whose id is not a Supabase user UUID.
  - Matching on "id missing from `auth.users`" was rejected on purpose: it would offer a deleted account's seat to the next holder of that address.
- **Conversion to invites.**
  - On the file store, `rebindLegacyRows()` (`membership.ts:89`) converts unbound rows naming the signed-in address into pending invites (`inv_rebind_…`, 30-day expiry, same role) and revokes older live invites.
  - Ownership never moves on an email. It is re-frozen on a remaining real admin, or left unowned until the admin invite is accepted.
  - A live invite blocks both the empty-workspace first-member rule and operator role claims, so an emptied workspace cannot be taken by a stranger.
- **Migration `supabase/migrations/0028_member_email_rebind_to_invites.sql`** does the same conversion for Postgres.
  - It is idempotent, with deterministic invite ids and `on conflict do nothing`.
  - Owners are re-frozen or set NULL, with a pending admin invite left behind.
  - Applied live: `supabase migration up --local` applied 0028 and 0029 cleanly.
- **Re-accept** uses the existing `/api/workspace/invites/[id]/accept` (the 0008 RPC on Postgres). It checks the signed-in email and binds the user's id.
  - The file-store accept now returns 409 when another id already holds the address in that workspace.

### D4: REST rejects `za_` when agent control is off (audit H3)

- `src/lib/agent-access/control-switch.ts:35` `requireAgentControlForBearer()`.
  - Called in `src/app/api/platform/v1/_lib/principal.ts:94`, before the credential authority is opened.
  - Called in `src/lib/auth/mfa-routes.ts:80`, so privileged routes do not grant a machine exception while the switch is off. There it applies only to `Bearer za_…`, so workspace API keys (`zk_`, from `fix/api-keys`) are not governed by `ZENITH_AGENT_CONTROL`. This is tested in `tests/auth/mfa-routes.test.ts` ("applies the agent kill switch (D4) to za_ bearers only").
  - `principal.ts` puts the check after `assertBearerSurface`, so it also sits after the `zk_` branch that `fix/api-keys` adds before it.
  - The refusal is 401 `unauthenticated` and names `ZENITH_AGENT_CONTROL`.
- Listing and revoking credentials stay available to signed-in people.
- `docs/AGENT-LINK.md` §4 now describes the kill switch accurately, surface by surface.
- **Live result:**
  - With `ZENITH_AGENT_CONTROL=1`, a fresh `za_` gets REST → 200.
  - After a restart with `=0`: the same key gets REST → **401**, `link/start` → 503 `link_unavailable`, and a browser session API call still returns 200.

### Item 5: per-client agent-link rate limit (audit C3)

- **Trusted client address.**
  - `src/lib/agent-access/link/protocol.ts:198` `trustedIpConfig()` reads `ZENITH_TRUSTED_IP_HEADER`, restricted to an allowlist of real proxy headers, and `ZENITH_TRUSTED_PROXY_HOPS`.
  - `x-forwarded-for` is read from the right, so client-prepended entries cannot mint buckets.
  - Vercel keeps the leftmost `x-forwarded-for`, as before.
  - `clientAddress()` (line 233) returns an IP, or `undefined`; it no longer returns `"shared"`.
- **Buckets.** `src/lib/agent-access/link/throttle.ts:52` `throttleLink()` checks:
  - a per-address bucket;
  - a per-own-identifier bucket: the device code on `/token`, the token hash on OAuth revoke;
  - a large anonymous ceiling when no trusted address is known.
- **Storage.** Buckets live in the existing shared table `agent.agent_rate_limits` (pg). No new migration was needed.
- **Hourly-window bug, also fixed.** The one-minute cleanup deleted the hourly rows, so the `link.start.hour` window never held, on either store.
  - `pgRateLimit` (`src/lib/agent-access/authority/pg.ts:592`) now keys buckets by window start, in milliseconds, and sweeps per scope.
  - `fileRateLimit` uses one limiter per window length.
- **Live result** (with `ZENITH_TRUSTED_IP_HEADER=x-forwarded-for`):
  - 7× `link/start` from 7 distinct IPs → `201` ×7. In the audit: 201 ×5, then 429 for everyone.
  - One IP: 201 ×4 (after 1 earlier call), then 429.
  - Another IP right after → 201.

### Item 6: approval grants only the requested scopes (audit M2)

- `src/app/(product)/agent/link/link-approval.tsx:62` `requestedScopeSet()` defaults the checkboxes to exactly the requested scopes plus `read`. Unrequested scopes are shown disabled.
- `src/lib/agent-access/control/browser.ts:156-160`: approving a scope outside `requestedScopes ∪ {read}` → 403 `scope_denied`. Narrowing is still allowed.
- **Live result:** `curl-e2e` requested `read,plan`, and the credential was issued with exactly `["read","plan"]` (`alice-09-agent-link-approve-requested-scopes-only.png`). In the audit, `write` was added as well.

### Item 7: invite flow sends the invitee to enrolment (audit M3)

- `src/app/(product)/invite/invitation-panel.tsx:68` `AuthenticatorRequired`. After a step-up refusal, the panel reads the account's factors:
  - no verified factor → "To join, first set up an authenticator app…" with a link to `/account/mfa/enrol?next=/invite?invite=…`;
  - a verified factor → a link to `/account/mfa/challenge?next=…`.
- `src/lib/auth/mfa-navigation.ts`: `mfaReturnPath` now allows `/invite`, so the "Return to review" link returns to the invitation.
- **Live result** (`bob-08a-invite-needs-authenticator.png`):
  1. Bob saw the enrol link.
  2. He enrolled through `/account/mfa/enrol?next=%2Finvite%3F…`.
  3. Accept → **200**, as a viewer of Alice Co (`bob-08b-invite-accepted.png`).

### D2: MFA step-up policy (`privilegedAction` / `mfa-routes.ts` / `mfa.ts`)

- `src/lib/auth/step-up-policy.ts:142` `stepUpRequirement()`, wired into `guardPrivilegedRoute`'s `/api/actions` branch (`mfa-routes.ts:65`).
- **Always step up** for trust/security actions:
  - admin-role actions;
  - the `connection` and `secrets` categories;
  - `deploy.approve`;
  - every `privilegedRoute()` path: members, invites, ownership, MFA, secrets, settings, integrations, account, GitHub binding, runner tokens, operation approve, and so on.
  - Non-deploy privileged actions, and deploy/operations actions without a provable target, also stay required.
- **Relaxed by target** (`deploy.apply`, `deploy.rollback`, `deploy.promote`, `ops.restartService`, `deploy.cancel`). The environment is resolved server-side with the handler's own `requireEnvironment` / `requireDeployment`. Body claims about class or provider are ignored. `environmentStepUp()` (line 123) decides:
  1. stored connection provider `sandbox` or `localstack` → not required;
  2. `approvalRequired` → required;
  3. class not sandbox/staging → required;
  4. unknown or foreign connection → required;
  5. otherwise → not required.
  - Anything unresolvable → required.
  - Demo mode (unconfigured + `ZENITH_DEMO_MODE=1`) → deploys not required.
- **Live result** (Carol, no authenticator):
  - "Deploy to sandbox" → `deploy.apply` **200** "Deploying revision 1 to sandbox" (`carol-14-sandbox-deploy-without-mfa.png`). In the audit this was 403.
  - The same session inviting a member → still **403** "Verify your authenticator".

### Item 9: ported audit fixes, combined into one headers config

- `a551e21` (from `5d72263`): `src/lib/auth/destination.ts:59` refuses a normalised `//host` path.
  - **Live result:** `/auth/continue?next=/.//evil.example` → `Location: /overview`. In the audit it went to `http://evil.example/`.
- `ad132ec` (from `035ee4d`) and `4286053` (from `6eb2745`) are merged into **one** `headers()` in `next.config.ts:78`:
  - `/:path*` → the baseline: `X-Frame-Options: DENY`, `nosniff`, Permissions-Policy. These are byte-identical to the hosted gateway's headers, and a test enforces that.
  - Sensitive pages add `frame-ancestors 'none'` and `Referrer-Policy`.
  - The middleware nonce CSP (above) supersedes the static CSP on platform pages, and also contains `frame-ancestors 'none'`.
  - The prod-readiness commit's "Managed by Zenith" provider-chip fix came along with it.

## 2. Tests added or updated

**New test files:**

| File | Count | Covers |
|---|---|---|
| `tests/auth/demo-mode.test.ts` | — | D1: flag parsing, middleware 503 for API and HTML, actor refusal, roles, banner |
| `tests/server/auth-boot.test.ts` | — | D1: every boot verdict, exit/warn, `register()` guards |
| `tests/security/csp.test.ts` | 21 | Policy builder, middleware nonce forwarding, HSTS prod-only, hosted rewrite untouched, source checks (no `force-static`, nonced inline scripts) |
| `tests/auth/session-cookies.test.ts` | 13 | Secure rules, 7-day max-age, httpOnly rules, middleware Set-Cookie, browser adapter |
| `tests/auth/session-revocation.test.ts` | 14 | Store, cutoffs, fail-closed, `sessionUserFromRequest`, sign-out ordering, `route()` liveness 401/503 |
| `tests/auth/member-email-rebind.test.ts` | 13 | D5: same-email second account gets nothing, legacy row → invite, re-accept binds id, wrong email refused, ownership re-freeze, no stranger bootstrap |
| `tests/auth/member-rebind-migration.test.ts` | 4 | PGlite runs 0001 + 0008 + 0028: conversion, idempotency, RPC accept binds id |
| `tests/agent-link-rate-limit.test.ts` | 17 | Trusted-IP rules, the audit repro (7 IPs → all 201), per-IP 429 only, spoofed XFF ceiling, hourly window, `/token` per device code, revoke buckets, pg minute+hour coexistence |
| `tests/auth/step-up-policy.test.ts` | — | D2 both sides, through the real `route()` |
| `tests/screens/link-approval.test.tsx` | — | Requested-only defaults; approve POST sends only those |

**New cases in existing files:**

- `tests/capabilities/routes.test.ts`: 6 cases, "agent kill switch (ZENITH_AGENT_CONTROL) on the REST API".
- `tests/agent-link-routes.test.ts`: widening → 403 `scope_denied`.
- `tests/screens/workspace-invite.test.tsx`: 4 cases for the enrol/challenge links.
- `tests/auth/mfa.test.ts`: `/invite` return path.

**Updated to the new behaviour.** No assertion was removed, and nothing was skipped.

- 10 files that test `za_` REST behaviour now enable the flag in `beforeEach`:
  - `adversarial/residual-hardening`
  - `connections/runner-routes`
  - `managed-serving/{domain,services}-route(s)`
  - `machines/runbook-routes`
  - `offered-catalog/route`
  - `placement/recommend-route`
  - `platform-ui/reads-and-loaders`
  - `server/appwire-admission`
  - `capabilities/routes`
- `auth/mfa-routes`: the bearer test enables the flag; the mock gains `isDemoMode`.
- `agent-link-routes`: the throttle test configures a trusted header. Without it, "shared" was the only reason the old assertion held.
- `auth/session-middleware`: max-age.
- `api/account-sessions`: records the revocation.
- `auth/public-origin`: mock export.
- `capabilities/current-product-roles`: `local` gets `none` when demo is off.
- `screens/landing-metadata`: `force-dynamic`.
- `ci/platform-coverage`: migration list.
- `security/anti-framing-headers`: the catch-all baseline is now asserted to equal the gateway's headers, instead of "no catch-all".
- `security/sensitive-inventory`: `public.revoked_sessions` classified in `src/lib/sensitivedata/inventory.ts`.
- `tests/e2e/default/support.mjs` now requests the four scopes it approves (not run here).

**Regression run.** `npx vitest run --maxWorkers=2 --testTimeout=90000 tests/auth tests/security tests/middleware tests/adversarial tests/api tests/capabilities tests/agent-link* tests/agent-v3 tests/screens tests/server tests/ci` gives **5461 passed, 2 failed, 100 skipped**.

- `sensitive-inventory` was fixed afterwards and now passes 13/13.
- `tests/ci/guest-file-write-gate.test.ts` "genuine-shaped modeled execution pass" **also fails on untouched master in this container**. It is an environment failure, not caused by this branch.
- Under load, the following were also run with the longer timeout and pass:
  - `tests/ops/route-wiring.test.ts` (6/6);
  - `tests/api/actions-idempotency-commit.test.ts`;
  - `product-adapters` "resolves resources from the manifest".
- Known environment issues noted by the audits: the container runs as root (`deploy/default-stack-j4` refuses root), and Node is 22.23.5.

**Static checks.** `npx tsc --noEmit` is clean on the full tree (run with `NODE_OPTIONS=--max-old-space-size=10000`), and eslint is clean on every changed file.

## 3. Commands to verify

```bash
npx tsc --noEmit && npx eslint $(git diff --name-only master -- '*.ts' '*.tsx' '*.mjs')
npx vitest run tests/auth tests/security tests/agent-link-rate-limit.test.ts tests/agent-link-routes.test.ts \
  tests/capabilities/routes.test.ts tests/screens/link-approval.test.tsx tests/screens/workspace-invite.test.tsx \
  tests/server/auth-boot.test.ts tests/ops/route-wiring.test.ts

# Live: start dockerd if needed, then local Supabase (CLI default ECR images)
npx -y supabase@latest start -x studio,realtime,storage-api,imgproxy,edge-runtime,logflare,vector,postgres-meta,supavisor
npx -y supabase@latest migration up --local          # applies 0028, 0029

# .env.local (gitignored): keys from `supabase status -o env`, plus
#   NEXT_PUBLIC_SITE_URL=http://localhost:3400  ZENITH_STORE=postgres  SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
#   ZENITH_SECRET_KEY=$(openssl rand -hex 32)  ZENITH_AGENT_CONTROL=1  ZENITH_AGENT_ORIGIN=http://localhost:3400
#   ZENITH_PLATFORM_DB=pglite  ZENITH_TRUSTED_IP_HEADER=x-forwarded-for
npx next build && npx next start -p 3400
curl -sI localhost:3400/login        # CSP nonce, HSTS, XFO, Referrer-Policy
```

The driver scripts are the audit's (`docs/audit/2026-12-09/scripts/auth-accounts/` on the audit branch), with paths adjusted. Run them in this order:

1. `signup.js` for alice, bob, eve and carol;
2. `onboard.js` / `onboard2.js`;
3. `invite.js` → 403 → `mfa.js alice` → `invite.js` → 201;
4. `accept.js eve` → unavailable;
5. `accept.js bob` → enrol link → `mfa.js bob /account/mfa/enrol?next=…` → `accept.js bob` → 200;
6. `link/start` (read,plan) → `approve.js` → `link/token` → REST 200 → `revoke.js` → REST 401;
7. `signout.js` → replay → 401;
8. restart with `ZENITH_AGENT_CONTROL=0` → REST 401.

## 4. Screenshots (`shots/auth-hardening/`)

- **Sign-up and onboarding:** `alice-01…05`, `bob-01…03`, `eve-01…04`, `carol-01…05`.
- **Invite:**
  - `alice-06-invite.png`: created, after Alice's MFA;
  - `alice-07-mfa-enrol.png`: shows a throwaway local TOTP setup key, valid only for this local stack;
  - `eve-08-invite.png`: Eve refused;
  - `bob-08a-invite-needs-authenticator.png`: the new enrol link;
  - `bob-07-mfa-enrol.png`;
  - `bob-08b-invite-accepted.png`.
- **Key:**
  - `alice-09-agent-link-approve-requested-scopes-only.png`;
  - `alice-11-integrations-linked-agents.png`;
  - `alice-12-after-revoke.png`;
  - `alice-13-approve-d4-key.png`.
- **D2:** `carol-14-sandbox-deploy-without-mfa.png`.
- **CSP:** `csp-*.png`, 12 pages, 0 violations.
- **D1:**
  - `d1-refuse-to-start.log`;
  - `d1-demo-banner-landing.png`;
  - `d1-demo-banner-overview.png`.

## 5. Still open

- **Edge-rendered pages and revoked cookies.** The middleware runs on the edge and cannot read the revocation store. A replayed cookie still passes the edge gate and the page shell renders until token expiry (≤ 1 h), but every `/api` call and server-component `getSessionUser()` refuses it.
  - Shortening `jwt_expiry` and setting `[auth.sessions] inactivity_timeout` in `supabase/config.toml` would tighten this. Not changed here.
- **Extra GoTrue round trips.** Every mutating `/api` call now makes one extra GoTrue round trip. MFA-guarded routes call `getUser` twice.
- **Revocation edge cases.**
  - The per-user cutoff also refuses a brand-new sign-in made in the same second as a sign-out.
  - Account deletion (`src/app/api/account/route.ts`) signs out without recording a revocation. Mutations still fail through the liveness check; GETs succeed until expiry.
- **Invite acceptance still needs AAL2.** This is a deliberate trust boundary under D2. The UX is now guided (item 7), but the copy on the MFA success screen still says "Return to review".
- **Postgres-store denial copy.** The Postgres-store denial message does not name a pending rebind invite. `/invite` lists it.
- **Waitlist client key.** `waitlistClientKey` still takes the leftmost `x-forwarded-for` entry. It should use `trustedIpConfig()`.
- **Approval scope check is not atomic.** The approval scope ceiling lives in `browser.ts`, so it spends one of the code's 5 lookups. Moving it into `approveLink` in `authority/{file,pg}.ts` would make it atomic.
- **No review-screen MFA hint.** There is no "requires authenticator" hint on the deploy review screen for production environments (`src/components/deploy/changes-review.tsx`).
- **`roleOf` and the `local` actor.** `roleOf` (`src/lib/actions/core.ts:138`) still treats `local` as admin for in-process scripts. HTTP callers can no longer obtain that actor outside demo mode.
- **`global-error.tsx`.** It keeps an un-nonced theme script. It only renders when the root layout fails, and it re-applies the theme in an effect.
- **Landing page caching.** The landing page is now dynamic (no `s-maxage`). This is the cost of a nonce CSP.
- **Audit items outside this area's list:**
  - M5: central CSRF Origin check;
  - M6: `/reset-password` recovery-only;
  - M4: workspace key inventory;
  - L1: REST `last_used_at`;
  - M9 / L3–L5.

## 6. Credentials and user actions needed

- **Production deploys.**
  - Set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`; otherwise the server refuses to boot.
  - For a demo, set `ZENITH_DEMO_MODE=1` explicitly.
  - Set `NEXT_PUBLIC_SITE_URL=https://…` so cookies are Secure behind a TLS proxy.
- **Self-hosted behind a proxy.** Set `ZENITH_TRUSTED_IP_HEADER` (and `ZENITH_TRUSTED_PROXY_HOPS`); otherwise link endpoints share the anonymous ceiling.
- **Migrations.** Apply `0028_member_email_rebind_to_invites.sql` and `0029_revoked_sessions.sql`. They are added to `scripts/ci/apply-supabase-migrations.sh`.
- **No cloud credentials** were used or needed.

## 7. Shared files touched (for integration)

- **Config and middleware:**
  - `next.config.ts` (`headers()`)
  - `src/middleware.ts` (CSP/HSTS wrapper)
  - `src/lib/supabase/middleware.ts`
  - `src/instrumentation.ts` (new)
  - `src/app/layout.tsx`
  - `src/app/page.tsx` (`force-dynamic`)
- **Packaging, deploy and docs:**
  - `package.json` (scripts only: `dev:demo`, `start:demo`)
  - `Dockerfile`, `docker-compose.yml`
  - `.env.local.example`
  - `docs/RUNNING.md`, `docs/AGENT-LINK.md`
- **Migrations:** `supabase/migrations/0028_member_email_rebind_to_invites.sql`, `0029_revoked_sessions.sql`, and `scripts/ci/apply-supabase-migrations.sh`.
- **Server code:**
  - `src/lib/server/request.ts`
  - `src/lib/server/actor.ts`
  - `src/lib/server/membership.ts`
  - `src/lib/server/workspace.ts`
  - `src/lib/server/workspace-sharing.ts`
  - `src/lib/server/account.ts`
  - `src/lib/db/pg/core.ts`
  - `src/lib/auth/mfa-routes.ts`
  - `src/lib/agent-access/authority/{pg,file}.ts`
  - `src/lib/sensitivedata/inventory.ts`
  - `src/app/api/platform/v1/_lib/{principal,browser}.ts`
- **Tests:** `tests/ci/platform-coverage.test.ts` (migration list) and the 10 platform route test files listed in §2.
