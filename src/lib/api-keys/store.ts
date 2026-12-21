/**
 * `platform.api_keys` storage (migration 68). Storage only: who may call what is decided in `service.ts`/`auth.ts`.
 * Every statement that names a key also names its workspace, so a key id from workspace A never reaches a row in B.
 */
import type { Sql } from "@/lib/controlplane/types";
import { ControlStoreError, requireText } from "@/lib/controlplane/db/errors";
import { textArray } from "@/lib/controlplane/db/sql";
import type { ApiKeyScope } from "./scopes";

export interface ApiKeyRecord {
  id: string;
  workspaceId: string;
  ownerId: string;
  name: string;
  scopes: ApiKeyScope[];
  secretHash: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
}

interface Row {
  id: string;
  workspace_id: string;
  owner_id: string;
  name: string;
  scopes: string[];
  secret_hash: string;
  created_at: string;
  expires_at: string | null;
  last_used_at: string | null;
  last_used_ip: string | null;
  revoked_at: string | null;
  revoked_by: string | null;
}

const COLUMNS = "id, workspace_id, owner_id, name, scopes, secret_hash, created_at, expires_at, last_used_at, last_used_ip, revoked_at, revoked_by";
const iso = (v: unknown): string | null => (v === null || v === undefined ? null : v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString());
const toRecord = (r: Row): ApiKeyRecord => ({
  id: r.id,
  workspaceId: r.workspace_id,
  ownerId: r.owner_id,
  name: r.name,
  scopes: (Array.isArray(r.scopes) ? r.scopes : []) as ApiKeyScope[],
  secretHash: r.secret_hash,
  createdAt: iso(r.created_at)!,
  expiresAt: iso(r.expires_at),
  lastUsedAt: iso(r.last_used_at),
  lastUsedIp: r.last_used_ip,
  revokedAt: iso(r.revoked_at),
  revokedBy: r.revoked_by,
});

/** Live keys one person may hold in one workspace; a bound on rows, not a security control. */
export const MAX_ACTIVE_KEYS_PER_OWNER = 25;
const PAGE = 500;

export interface InsertApiKeyInput {
  id: string;
  workspaceId: string;
  ownerId: string;
  name: string;
  scopes: ApiKeyScope[];
  secretHash: string;
  expiresAt: string | null;
}

export async function insertApiKey(sql: Sql, input: InsertApiKeyInput): Promise<ApiKeyRecord> {
  const ws = requireText("workspaceId", input.workspaceId, 128);
  const owner = requireText("ownerId", input.ownerId, 128);
  return sql.tx(async (tx) => {
    // Serialise one owner's creations so the quota cannot be raced past.
    await tx.query("select pg_advisory_xact_lock(hashtext($1))", [`api_keys:${ws}:${owner}`]);
    const [count] = await tx.query<{ n: number | string }>(
      "select count(*) as n from platform.api_keys where workspace_id = $1 and owner_id = $2 and revoked_at is null and (expires_at is null or expires_at > clock_timestamp())",
      [ws, owner]
    );
    if (Number(count?.n ?? 0) >= MAX_ACTIVE_KEYS_PER_OWNER)
      throw new ControlStoreError("conflict", `You already have ${MAX_ACTIVE_KEYS_PER_OWNER} active API keys in this workspace. Revoke one first.`);
    const rows = await tx.query<Row>(
      `insert into platform.api_keys (id, workspace_id, owner_id, name, scopes, secret_hash, expires_at)
       values ($1, $2, $3, $4, $5::text[], $6, $7::timestamptz) returning ${COLUMNS}`,
      [input.id, ws, owner, input.name, textArray(input.scopes), input.secretHash, input.expiresAt]
    );
    return toRecord(rows[0]!);
  });
}

/** One key by id, only within `workspaceId`. */
export async function getApiKey(sql: Sql, workspaceId: string, id: string): Promise<ApiKeyRecord | undefined> {
  const rows = await sql.query<Row>(`select ${COLUMNS} from platform.api_keys where workspace_id = $1 and id = $2`, [workspaceId, id]);
  return rows[0] ? toRecord(rows[0]) : undefined;
}

/** One key by id across workspaces — the bearer path only, which then binds the caller to the row's workspace. */
export async function findApiKeyById(sql: Sql, id: string): Promise<ApiKeyRecord | undefined> {
  const rows = await sql.query<Row>(`select ${COLUMNS} from platform.api_keys where id = $1`, [id]);
  return rows[0] ? toRecord(rows[0]) : undefined;
}

export async function listOwnerApiKeys(sql: Sql, workspaceId: string, ownerId: string): Promise<ApiKeyRecord[]> {
  const rows = await sql.query<Row>(
    `select ${COLUMNS} from platform.api_keys where workspace_id = $1 and owner_id = $2 order by created_at desc, id limit ${PAGE}`,
    [workspaceId, ownerId]
  );
  return rows.map(toRecord);
}

export async function listWorkspaceApiKeys(sql: Sql, workspaceId: string): Promise<ApiKeyRecord[]> {
  const rows = await sql.query<Row>(`select ${COLUMNS} from platform.api_keys where workspace_id = $1 order by created_at desc, id limit ${PAGE}`, [workspaceId]);
  return rows.map(toRecord);
}

/**
 * Revoke. `ownerId` null means an admin revoking any key in the workspace. Idempotent: an already revoked key is
 * returned unchanged. Undefined when no such key exists in this workspace (or it is not the owner's).
 */
export async function revokeApiKey(sql: Sql, input: { workspaceId: string; id: string; ownerId: string | null; revokedBy: string }): Promise<ApiKeyRecord | undefined> {
  const rows = await sql.query<Row>(
    `update platform.api_keys set revoked_at = coalesce(revoked_at, clock_timestamp()), revoked_by = coalesce(revoked_by, $4)
     where workspace_id = $1 and id = $2 and ($3::text is null or owner_id = $3::text) returning ${COLUMNS}`,
    [input.workspaceId, input.id, input.ownerId, requireText("revokedBy", input.revokedBy, 128)]
  );
  return rows[0] ? toRecord(rows[0]) : undefined;
}

/** Record a successful use. Coarse (once a minute per key) so a busy key does not write on every request. */
export async function touchApiKey(sql: Sql, workspaceId: string, id: string, ip: string | null): Promise<void> {
  await sql.query(
    `update platform.api_keys set last_used_at = clock_timestamp(), last_used_ip = $3
     where workspace_id = $1 and id = $2 and (last_used_at is null or last_used_at < clock_timestamp() - interval '60 seconds' or last_used_ip is distinct from $3)`,
    [workspaceId, id, ip === null ? null : ip.slice(0, 64)]
  );
}
