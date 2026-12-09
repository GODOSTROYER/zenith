/**
 * Self-serve workspace API keys (fix/api-keys, audit 2026-12-09 M1/M4/L1). Expand-only: one new table, no change to any
 * existing table, function or grant.
 *
 * A key belongs to one workspace and one human owner. Only `sha256(token)` is stored; the token itself is shown once at
 * creation. `id` doubles as the public prefix (`zk_` + 16 base32 characters) and is not secret. Effective permissions are
 * never stored: they are recomputed on every request from the owner's CURRENT role (`src/lib/api-keys/scopes.ts`), so a
 * role downgrade shrinks every key the person made.
 *
 * PRIVILEGES: no role statements here, so the migration stays a plain expand (tables, indexes, RLS) that the upgrade
 * compatibility checker admits by itself. The emitted Supabase SQL's aggregate hardening revokes anon/authenticated
 * and narrows service_role to select/insert/update on this table (emit.ts) — revoked keys are history, never deleted.
 *
 * NUMBERING: PR #74 also adds platform migrations 64..67. Versions must be contiguous, so whichever branch merges second
 * renumbers its files (and the export names in `index.ts`) and re-runs `npx tsx scripts/platform/emit-sql.ts`. The SQL
 * text is version-independent, so renumbering does not change this migration's checksum.
 */
export const migration0064ApiKeys = {
  version: 64,
  name: "api_keys",
  sql: `
create table if not exists platform.api_keys (
  id text primary key check (id ~ '^zk_[A-Z2-7]{16}$'),
  workspace_id text not null check (length(workspace_id) between 1 and 128),
  owner_id text not null check (length(owner_id) between 1 and 128),
  name text not null check (length(name) between 1 and 64),
  scopes text[] not null check (cardinality(scopes) between 1 and 3 and scopes <@ array['read','write','deploy']::text[] and 'read' = any(scopes)),
  secret_hash text not null unique check (secret_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz,
  last_used_at timestamptz,
  last_used_ip text check (last_used_ip is null or length(last_used_ip) <= 64),
  revoked_at timestamptz,
  revoked_by text,
  check (expires_at is null or expires_at > created_at),
  check ((revoked_at is null) = (revoked_by is null))
);
create index if not exists api_keys_owner on platform.api_keys (workspace_id, owner_id, created_at desc);
create index if not exists api_keys_workspace on platform.api_keys (workspace_id, created_at desc);
alter table platform.api_keys enable row level security;
`,
} as const;
