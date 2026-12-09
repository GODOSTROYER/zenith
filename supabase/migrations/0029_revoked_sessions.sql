-- 0029 — signed-out sessions, refused before their access token expires (auth.md §3 H4).
--
-- Supabase access tokens are verified by signature (`getClaims()`), so a token
-- copied before sign-out stayed valid for the rest of its `jwt_expiry` (1 h).
-- Sign-out still deletes the GoTrue session (its refresh token dies there);
-- this table is what lets every app instance refuse the already-issued access
-- token too. `src/lib/auth/session-revocation.ts` is the only reader/writer,
-- through the service-role client (`pgClient()`), on `ZENITH_STORE=postgres`.
-- The file store keeps the same rows in `<ZENITH_DATA>/revoked-sessions.json`.
--
-- Two kinds of row, one key space:
--   * `session:<session_id>` — that JWT session is over; `not_before` is null.
--   * `user:<user_id>` — every session of the user ended (`signOut` with the
--     default global scope, "sign out everywhere"); tokens of that user issued
--     at or before `not_before` (unix seconds, compared with the JWT `iat`)
--     are refused, which covers the other devices' sessions whose ids this
--     server never saw.
-- `expires_at` is the latest moment a covered token can still verify (the
-- token's `exp`, or cutoff + token lifetime). After it the row means nothing,
-- reads ignore it, and writers prune it.
--
-- RLS on with no policies and explicit ACLs: browser identities (anon,
-- authenticated) can neither read who signed out nor un-revoke a session.
-- Re-runnable.

create table if not exists public.revoked_sessions (
  id text primary key check (id ~ '^(session|user):[A-Za-z0-9-]{1,64}$'),
  not_before bigint check (not_before is null or not_before >= 0),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  check ((id like 'user:%') = (not_before is not null))
);

create index if not exists revoked_sessions_expires_at on public.revoked_sessions (expires_at);

alter table public.revoked_sessions enable row level security;
revoke all on table public.revoked_sessions from public, anon, authenticated;
grant select, insert, update, delete on table public.revoked_sessions to service_role;
