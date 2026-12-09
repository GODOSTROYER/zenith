# Audit — auth-accounts (sign-up, login, users, roles, API keys)

**Date:** 2026-12-09
**Base:** `master` @ `06b9c0f`
**Branch:** `claude/audit-auth-accounts-2026-12-09`

**How it was run:** against a **real local Supabase stack**. I used `npx supabase start` with Docker; images were pulled from `public.ecr.aws` because Docker Hub rate-limited. All 27 migrations were applied. Email confirmation was on, and mail was caught by Mailpit. The app was a real `next build && next start` with `ZENITH_STORE=postgres` and `ZENITH_AGENT_CONTROL=1`, driven in headless Chromium (Playwright) plus `curl`. **No test harness was substituted** for the auth stack.

Classification:
- **WORKS:** verified live.
- **BROKEN:** reproduced.
- **MISSING:** the feature does not exist.
- **PROD-BLOCKER:** must be fixed or configured before production.

## 1. Verdict table

| Area | Verdict | Evidence |
|---|---|---|
| Email/password sign-up → confirm email → session | **WORKS** | `alice-01..03`: Mailpit link → `/auth/callback` → `/onboarding` |
| Password login | **WORKS** | `gate.js` login; `auth-form.tsx:153` |
| Google / GitHub OAuth | **WORKS (code)**, not run | No provider credentials. PKCE + `flowId` in `src/app/auth/callback/route.ts:61-67` |
| Magic link / OTP | **MISSING** (UI) | Callback accepts `token_hash` (`callback/route.ts:13,69-71`), but no UI calls `signInWithOtp` |
| Password reset | **WORKS, with a gap** | `/reset-password` accepts *any* session, not only a recovery session (§3 M6) |
| Sign-out | **WORKS, with a gap** | POST-only (GET → 405). The access token stays valid after sign-out (§3 H4) |
| Session refresh / expiry | **WORKS, with gaps** | `getClaims()` middleware; `jwt_expiry=3600`, refresh rotation. No inactivity or timebox limit |
| Waitlist gate | **WORKS** (app gate) | Direct Supabase API sign-up succeeded (DB hook off), but the app redirects to `/waitlist` and the API returns 403 (`waitlist-gate-mallory.png`) |
| Onboarding → workspace + project | **WORKS** | `alice-04/05`; rows in `workspaces`, `projects`, `members` |
| Invites (email-bound) | **WORKS** | Eve gets "unavailable" on Bob's link (`eve-08`); Bob accepts (`bob-08`) |
| Roles (viewer/editor/admin) | **WORKS** | Viewer inviting → 403 "needs the admin role". A viewer cannot get a `write` key |
| MFA step-up on privileged actions | **WORKS**, UX **BROKEN** | Invite and accept need AAL2. The invitee is pointed at `/challenge`, not enrolment (§3 M3) |
| Tenant isolation, UI + API | **WORKS** | Eve → Alice's project 404, workspace select 403, platform API (header or query) 404 |
| API key (`za_`) create → use → revoke → 401 | **WORKS** | Device-code link, approved in the browser, issued once (2nd exchange → 410), 200 on REST, revoked in the UI → 401 on the next call |
| Key hashing at rest | **WORKS** | `token_hash = sha256(token)` verified; the plaintext is not in the DB |
| Key workspace isolation | **WORKS** | `?workspace=<other>` → 404. Non-configured host → 401 |
| Key `last_used_at` | **BROKEN** | Stays NULL after REST use |
| Kill switch `ZENITH_AGENT_CONTROL` | **BROKEN** | Off → link 503 and MCP `control_disabled`, but **REST still 200** |
| Rate limiting (link endpoints) | **PROD-BLOCKER (self-hosted)** | One global bucket off Vercel: 5 different IPs → 6th caller 429 |
| Open redirect after login | **BROKEN → FIXED** | `/login?next=/.//evil.example` → `http://evil.example/` (signed in) |
| Clickjacking on auth/consent pages | **BROKEN → FIXED (scoped)** | No framing headers anywhere. Fixed for the auth, consent and account pages |
| Cookie flags | **PROD-BLOCKER** | `sb-*` cookies: `httpOnly=false`, no `Secure`, 400-day max-age |
| CSRF | **Partial** | Privileged routes check Origin. Others rely on SameSite=Lax only |
| RLS (`supabase/migrations`) | **WORKS** (deny-all) | All 174 tables have RLS on. `agent`/`platform`/`hosted` are not exposed. Isolation is app-enforced (service role) |
| Personal API key / PAT for humans | **MISSING** | Only the device-code agent link; there is no "create API key" screen |
| AWS-like org / IAM model | **Partial** | See §6 |

## 2. Fixes made on this branch (with tests)

1. **Open redirect via dot-segments.** `src/lib/auth/destination.ts` — `safeNextPath`.
   - **Before:** `new URL()` normalised `/.//evil.com` into the path `//evil.com`, which the browser treats as another origin.
   - **Change:** the function now refuses a normalised path that starts with `//`.
   - **Test:** `tests/auth/destination.test.ts` ("refuses dot segments…").
   - **Verified live:** before the fix the redirect chain ended at `http://evil.example/`; after it, at `/overview` (`open-redirect-before-fix.png` / `-after-fix.png`).
2. **Anti-framing headers on access-granting pages.** `next.config.ts` `headers()`.
   - **Headers added:** `X-Frame-Options: DENY`, `CSP: frame-ancestors 'none'`, `nosniff` and `Referrer-Policy`.
   - **Pages covered:** `/login`, `/signup`, `/forgot-password`, `/reset-password`, `/agent/link`, `/invite`, `/integrations`, `/workspace`, `/account/**`, `/admin/**` and `/onboarding`.
   - **Why scoped:** the headers are deliberately not global, because hosted customer apps are served by the same server.
   - **Test:** `tests/security/anti-framing-headers.test.ts`.
   - **Verified live** with `curl -I` on `/login` and `/agent/link`.

Regression run: `npx vitest run tests/auth tests/security tests/middleware tests/adversarial` → **1142 passed, 36 skipped, 0 failed**. `tsc --noEmit` and `eslint` are clean on the changed files.

## 3. Findings by severity

### Critical / PROD-BLOCKER

**C1. Demo mode is an unauthenticated admin, and nothing stops it in production.** Code-verified.
- `src/lib/supabase/middleware.ts:15` skips auth when Supabase keys are absent.
- `src/lib/server/actor.ts:69` returns `demoActor()` and `:93-95` makes it admin.
- The only guard is `src/lib/hosted/index.ts:55-60`, and it runs only under `ZENITH_HOSTED_MODE=1`.
- The `Dockerfile` defaults the Supabase args to empty with `NODE_ENV=production`, and `docker-compose.yml` binds `0.0.0.0:3400`.
- A misconfigured production image is therefore an open admin console.
- **Fix:** refuse to boot when `NODE_ENV=production` and Supabase is unset, unless `ZENITH_DEMO=1` is set explicitly.

**C2. Session cookies are readable by JavaScript and not Secure.** Verified live.
- The Playwright storage state shows `sb-127-auth-token.0/.1` with `httpOnly=false`, `secure=false`, `sameSite=Lax` and a 400-day lifetime.
- There is no `cookieOptions` override in `src/lib/supabase/*`.
- Any XSS steals the refresh token.
- **Fix:** pass `cookieOptions: { secure: true }` in production. Moving to httpOnly needs server-only auth calls.
- Add HSTS and a real CSP.

**C3. Link endpoints share one global rate-limit bucket off Vercel.** Verified live.
- `src/lib/agent-access/link/protocol.ts:174-179` returns `"shared"` unless `VERCEL` is set.
- `link/start` with five different `x-forwarded-for` values → `201×5`, then `429` for everyone.
- One client can lock every user out of linking agents.
- **Fix:** key the limit on a trusted proxy IP header (as the waitlist does with `ZENITH_WAITLIST_TRUSTED_IP_HEADER`).

### High

**H1. Open redirect after login.** FIXED (§2).
- **Chain:** `src/lib/supabase/middleware.ts:73-79` → `src/app/auth/continue/route.ts:25,36` → `NextResponse.redirect`.
- **Also reachable:** client-side through `auth-form.tsx:155`, from the `destinationAfterSignIn(next)` call.

**H2. Member rows are matched by email, so a second account can take over a seat and its ownership.**
- **Where:** `src/lib/server/membership.ts:113` matches `m.id === user.id || m.email === email`. Lines 124-128 then rewrite `member.id` *and* `ws.ownerId` to the new user.
- **Proof:** reproduced on the file store by the sub-audit; I verified the code myself.
- **Exposure:** any path where a different Supabase user later holds the same email. Examples: an email change followed by re-registration, or a deleted account whose member rows remain.
- **Fix:** bind by email only while the row has no real user id (a pending invite).
- **Not fixed here:** this needs an owner decision about legacy seeded rows.

**H3. The agent kill switch does not cover the REST API.** Verified live.
- **Doc claim:** `docs/AGENT-LINK.md:136-138` says unsetting `ZENITH_AGENT_CONTROL` makes "every issued credential stop working".
- **Reality:** with `ZENITH_AGENT_CONTROL=0` running, `link/start` → 503 and MCP v2 → `control_disabled`, but `GET /api/platform/v1/operations` with a live `za_` → **200**.
- **Cause:** `src/app/api/platform/v1/_lib/principal.ts:89` uses `requireCredentialAuthority()`, which never checks the flag (`link/protocol.ts:266` does).
- **Proposed fix (not applied):** in `resolveCaller`, when `authority.kind === "pg"` and the flag is not `"1"`, throw `unauthenticated`.
- **Why not applied:** about 12 route test files use `za_` bearers without the flag, so this is a deliberate behaviour change for the owner to approve.

**H4. Sign-out does not invalidate the current access token.** Verified live.
- **Repro:** copy Eve's cookie, `POST /auth/signout` (200), then replay the old cookie.
- **Result:** `/api/me` → `signedIn:true` and Eve's project → 200.
- **Cause:** `getClaims()` verifies the JWT signature only, so the token lives until `jwt_expiry` (3600 s).
- **Mitigations:**
  - shorten `jwt_expiry`;
  - check the session (`getUser`, or `session_id` against `auth.sessions`) on sensitive routes;
  - set `[auth.sessions] inactivity_timeout`.

### Medium

**M1. No user-facing API key or personal access token.**
- The only REST credential is the `za_` agent credential, obtained through the device-code flow (curl `link/start` → browser approve → `link/token`).
- That works, as shown above, but there is no "Create API key" screen, no copy-once secret and no per-key naming at creation.
- There is also no AWS-style access-key-id + secret pair.

**M2. The approval screen grants more than the client asked for.**
- `curl-audit` requested `read,plan`; the screen pre-ticks `write` and issued `read,plan,write`.
- Evidence: `alice-09-agent-link-approve.png` shows "Asked for read, plan" with `write` checked.
- **Fix:** default the checkboxes to the requested scopes.

**M3. Accepting an invite needs MFA, and the error sends new users to the wrong page.**
- Bob (no authenticator) clicking Accept got a 403: "Verify your authenticator… Open /account/mfa/challenge".
- That page is useless without a factor; he needs `/account/mfa/enrol`. The path is also printed as text, not a link.
- Every invitee must enrol TOTP before joining, which is heavy friction for viewers.
- Decide whether accepting a *viewer* invite should be privileged at all (`src/lib/auth/mfa-routes.ts`).

**M4. Admins can revoke other members' keys but cannot see them.**
- `listCredentials` filters by subject (`src/lib/agent-access/authority/pg.ts:476-484`).
- Alice's Integrations page listed 1 key while Bob's key in her workspace existed (`alice-11`).
- **Missing:** a workspace-wide key inventory, which is basic IAM hygiene.

**M5. No central CSRF check for cookie-authenticated mutations.**
- `route()` (`src/lib/server/request.ts`) has no Origin or `Sec-Fetch-Site` check.
- Only MFA-privileged routes (`src/lib/auth/mfa.ts:19-28`) and a few others (`src/lib/waitlist/http.ts:14-26`) check.
- Everything else relies on SameSite=Lax, which does not stop same-site sibling origins (e.g. hosted apps on a subdomain of the same registrable domain).

**M6. `/reset-password` accepts any session.**
- `auth-form.tsx:118-128` treats any `getSession()` as a recovery session.
- With `secure_password_change=false` (`supabase/config.toml:228`), whoever holds a live session can set a new password without the current one.
- This bypasses the current-password check on `/account`.

**M7. MFA is not enforced at login.**
- Only step-up is required, for privileged mutations. A stolen password gives AAL1 read access to everything.
- The per-workspace `requireForAllMutations` setting exists, but defaults off.

**M8. Self-hosted policy: the first sign-up into an empty workspace becomes admin.**
- `src/lib/auth/policy.ts:37-42` sets `emptyWorkspaceGrantsAdmin: true`.
- Open sign-up (`config.toml:176`) makes this reachable.

**M9. The audit log is not tamper-evident and has no retention.**
- `public.audit_events` has no append-only trigger, unlike `platform.*`.
- The TODO is at `src/lib/db/pg/audit.ts:131-135`.

### Low

- **L1. `last_used_at` is never set by REST use.** `touch()` is called only from MCP (`control/boundary.ts:48`, `v3/auth.ts:132`). Verified: still NULL after calls.
- **L2. Viewing an approval page 6 times burns the link code.** Each view adds to `failed_lookups` (`pg.ts:308-319`).
- **L3. Leftover table grants.** 19 `public` tables keep Supabase-default full grants (incl. TRUNCATE) to `anon`/`authenticated`. RLS blocks the rows, but revoke the grants as defence in depth.
- **L4. Sessions have no absolute timebox or inactivity timeout** (`config.toml:272-276`).
- **L5. Password policy is weak.** `password_requirements=""`; minimum length 8 only.
- **L6. Operator allowlists live in env only.** `ZENITH_OPS_ADMIN_IDS` and `ZENITH_WAITLIST_ADMIN_IDS` have no audit and need a redeploy to change. Admin *reads* (billing, waitlist) don't require AAL2.
- **L7. The waitlist DB hook is not enabled in `config.toml`.** It is commented at lines 279-281, so direct `/auth/v1/signup` with the publishable key creates accounts.
  - The app gate still blocks them (verified).
  - Separately, 0013 allows any Google sign-up through the hook by design.
- **L8. `docs/OWNERSHIP.md` has a misleading name.** It is about code ownership, not workspace ownership.

## 4. What WORKS, in detail (verified live)

- **Waitlist gate:** with `ZENITH_WAITLIST_GATE_ENABLED=1`, a user created behind the app's back (Mallory) is sent to `/waitlist` and `POST /api/workspace` → 403.
- **Invites:**
  - creating one needs admin + AAL2;
  - the link is bound to the invited email (Eve refused);
  - Bob accepted as `viewer`;
  - the `members` table shows the roles.
- **Role enforcement:**
  - viewer `POST /api/workspace/invites` → 403;
  - viewer link approval issued `read,plan` only (no `write`).
- **Tenant isolation:**
  - `GET /api/projects/<A's>` as Eve → 404;
  - `POST /api/workspace/select {A}` → 403 "not a member";
  - `/api/platform/v1/operations` with `x-zenith-workspace: A`, `?workspace=A`, or both → 404;
  - unauthenticated `/api/*` → 401.
- **`za_` lifecycle:**
  - `link/start` → approve in the browser → `link/token` issues once (second exchange → 410 `expired_token`);
  - REST 200;
  - `?workspace=<other>` → 404;
  - wrong host → 401;
  - bogus token → 401;
  - revoked from the UI → **401 on the very next request**;
  - stored as `sha256` (hash matched by hand).
- **RLS:** deny-all; `agent`/`platform`/`hosted` schemas are not exposed to PostgREST. SECURITY DEFINER functions set `search_path` and are not executable by `anon`/`authenticated`.

## 5. Reproduce

```bash
# 1. Docker + local Supabase (Docker Hub was rate-limited; the CLI's default ECR images work)
dockerd &                                   # if no daemon is running
npx -y supabase@latest start -x studio,realtime,storage-api,imgproxy,edge-runtime,logflare,vector,postgres-meta,supavisor
# 2. .env.local (gitignored), using the keys printed by `supabase start`:
#    NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
#    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable>
#    SUPABASE_SERVICE_ROLE_KEY=<service role>
#    NEXT_PUBLIC_SITE_URL=http://localhost:3400
#    ZENITH_SECRET_KEY=$(openssl rand -hex 32)
#    ZENITH_STORE=postgres
#    SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres
#    ZENITH_AGENT_CONTROL=1
#    ZENITH_AGENT_ORIGIN=http://localhost:3400
#    ZENITH_PLATFORM_DB=pglite
npm ci && npx next build && npx next start -p 3400
# 3. Drive the journey (scripts in docs/audit/2026-12-09/scripts/auth-accounts/, run from that dir)
node signup.js alice@zenith.test "Alice Owner" 'alice-pass-2026!' alice   # confirm link read from Mailpit :54324
node onboard.js alice "Alice Co" && node onboard2.js alice
node signup.js bob@zenith.test "Bob Viewer" 'bob-pass-2026!!' bob
node signup.js eve@zenith.test "Eve Other" 'eve-pass-2026!!' eve && node onboard.js eve "Eve Corp" && node onboard2.js eve
node invite.js            # 403 (needs MFA) → node mfa.js alice → node invite.js → 201
node accept.js eve        # "invitation unavailable"
node accept.js bob        # 403 (MFA) → node mfa.js bob → node accept.js bob → 200
# 4. API key
curl -s -X POST localhost:3400/api/agent/link/start -H 'content-type: application/json' \
  -d '{"clientName":"curl-audit","protocolVersion":1,"requestedScopes":["read","plan"]}' > start.json
node approve.js alice <userCode> alice-09-agent-link-approve
curl -s -X POST localhost:3400/api/agent/link/token -H 'content-type: application/json' \
  -d '{"deviceCode":"<zl_…>","protocolVersion":1}'            # → za_… once; a repeat → 410
curl localhost:3400/api/platform/v1/operations -H "authorization: Bearer $TOK"   # 200
node revoke.js                                                                  # UI revoke
curl localhost:3400/api/platform/v1/operations -H "authorization: Bearer $TOK"   # 401
# 5. Kill switch (H3): restart with ZENITH_AGENT_CONTROL=0, call REST with a live token → 200
# 6. Open redirect (H1), signed-in cookie:
curl -sD- -o/dev/null "localhost:3400/login?next=%2F.%2F%2Fevil.example" -H "cookie: $CK"   # → /auth/continue?next=…
curl -sD- -o/dev/null "localhost:3400/auth/continue?next=%2F.%2F%2Fevil.example" -H "cookie: $CK"  # pre-fix: Location http://evil.example/
# 7. Sign-out replay (H4): node signout.js, then curl /api/me with the saved pre-signout cookie → signedIn:true
# 8. Rate limit (C3): 7× POST /api/agent/link/start with distinct x-forwarded-for → 201×5, 429×2
```

**Screenshots:** `docs/audit/2026-12-09/shots/auth-accounts/`. All are real and unedited.
- Bob's MFA-error screen was overwritten by the later successful run; the 403 response text is quoted in M3.
- `open-redirect-before-fix.png` shows Chrome's resolution error for `evil.example`, i.e. the browser really left the origin.

## 6. AWS-like comparison: what is missing

| AWS concept | Zenith today | Gap |
|---|---|---|
| Organization / SCPs | none above the workspace | No org, no cross-workspace guardrails or billing roll-up |
| Root account | workspace **owner** (transferable, `0008_workspace_ownership.sql`) | No break-glass root, no root-MFA requirement |
| IAM users | members per workspace | No groups, no de-provisioning hooks |
| IAM roles / policies | 3 fixed roles (viewer < editor < admin) + per-key project/env/scope narrowing | No custom roles, no policy documents, no permission boundaries, no resource-level grants for humans |
| Access keys | `za_` (sha256 at rest, ≤30 days, scoped, revocable, instant revoke) | No self-serve creation, no key-id/secret pair, no rotation workflow, no admin-wide inventory (M4), no last-used on REST (L1) |
| STS / assume-role | customer cloud IAM roles via OIDC (other area) | No user-level role switching across workspaces |
| MFA | TOTP, step-up on privileged actions | Not enforced at login, no WebAuthn, no recovery codes (unverified) |
| SSO / SAML / SCIM | Google + GitHub OAuth only | No SAML or OIDC enterprise SSO, no SCIM |
| CloudTrail | `audit_events` per workspace | Not append-only, no retention, operator actions and allowlist changes not recorded (M9, L6) |
| Sessions | Supabase JWT 1 h + refresh | No session list or "sign out everywhere" UI (unverified), access token survives sign-out (H4) |

## 7. Prioritised remaining work for production

1. Refuse to boot in demo mode under `NODE_ENV=production` (C1).
2. Fix the cookie flags: `Secure`, plus HSTS and a CSP (C2).
3. Key the link rate limit on a trusted IP header (C3).
4. Fix email-based member rebinding (H2).
5. Make the kill switch cover REST, after owner sign-off (H3).
6. Bound the token lifetime after sign-out (H4).
7. Add a central Origin / `Sec-Fetch-Site` check in `route()` (M5).
8. Require a real recovery session on `/reset-password` and set `secure_password_change=true` (M6).
9. Default link scopes to what the client requested (M2), and add a workspace key inventory plus REST last-used (M4, L1).
10. Make invite acceptance usable for new users: link to enrolment, and reconsider requiring MFA for viewers (M3).
11. Add a self-serve API key / PAT, if humans are meant to call the REST API (M1).
12. Make `audit_events` append-only with retention (M9), revoke the leftover anon/authenticated grants (L3), and set session timeouts and password rules (L4, L5).
13. Production Supabase checklist (UNVERIFIED here):
    - enable the `before_user_created` hook;
    - set `ZENITH_WAITLIST_GATE_ENABLED=1` with a fixed cutoff;
    - restrict `site_url` and redirect URLs to the production origin;
    - configure SMTP and raise `email_sent` above 2/h.
