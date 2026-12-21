/**
 * API key management: create, list (own / workspace inventory), revoke. Every rule that is not storage lives here:
 * the role ceiling at creation, the admin-only inventory, owner-or-admin revocation, and the audit entries.
 */
import { randomUUID } from "node:crypto";
import { BrokerError, notFound } from "@/lib/capabilities/errors";
import { ControlStoreError } from "@/lib/controlplane/db/errors";
import { defaultApiKeyDeps, type ApiKeyDeps } from "./deps";
import { effectiveScopes, normalizeRequestedScopes, scopesAllowedFor, type ApiKeyScope, type WorkspaceRoleOrNone } from "./scopes";
import { insertApiKey, listOwnerApiKeys, listWorkspaceApiKeys, revokeApiKey, type ApiKeyRecord } from "./store";
import { mintApiKey } from "./token";

export const MAX_EXPIRY_DAYS = 365;

export interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  scopes: ApiKeyScope[];
  effectiveScopes: ApiKeyScope[];
  ownerId: string;
  ownerName?: string;
  ownerEmail?: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  status: "active" | "expired" | "revoked";
}

export interface Person {
  id: string;
  name: string;
}

export function statusOf(key: Pick<ApiKeyRecord, "revokedAt" | "expiresAt">, now: number): ApiKeyView["status"] {
  if (key.revokedAt) return "revoked";
  if (key.expiresAt !== null && Date.parse(key.expiresAt) <= now) return "expired";
  return "active";
}

/** The response shape. Never carries `secretHash`. */
export function viewOf(key: ApiKeyRecord, ownerRole: WorkspaceRoleOrNone, now: number, owner?: { name?: string; email?: string }): ApiKeyView {
  const status = statusOf(key, now);
  return {
    id: key.id,
    name: key.name,
    prefix: key.id,
    scopes: [...key.scopes],
    effectiveScopes: status === "active" ? effectiveScopes(key.scopes, ownerRole) : [],
    ownerId: key.ownerId,
    ...(owner?.name ? { ownerName: owner.name } : {}),
    ...(owner?.email ? { ownerEmail: owner.email } : {}),
    createdAt: key.createdAt,
    expiresAt: key.expiresAt,
    lastUsedAt: key.lastUsedAt,
    lastUsedIp: key.lastUsedIp,
    revokedAt: key.revokedAt,
    status,
  };
}

const auditEvent = (deps: ApiKeyDeps, workspaceId: string, actor: Person | { type: "system"; id: string; name: string }, actionId: string, result: "ok" | "denied", summary: string, input: Record<string, unknown>) => ({
  id: randomUUID(),
  ts: new Date(deps.now()).toISOString(),
  workspaceId,
  actor: "type" in actor ? actor : { type: "user" as const, id: actor.id, name: actor.name },
  actionId,
  input,
  result,
  summary,
});

function storeError(error: unknown): never {
  if (error instanceof ControlStoreError && error.code === "conflict") throw new BrokerError("conflict", error.message);
  throw error;
}

export interface CreateApiKeyInput {
  workspaceId: string;
  owner: Person;
  name: string;
  scopes: readonly string[];
  /** null = never expires */
  expiresInDays: number | null;
}

/** Create a key. The plaintext token is in the result and nowhere else, ever. */
export async function createApiKey(input: CreateApiKeyInput, deps: ApiKeyDeps = defaultApiKeyDeps()): Promise<{ key: ApiKeyView; secret: string }> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 64) throw new BrokerError("invalid_request", "Name the key (1 to 64 characters).");
  if (input.expiresInDays !== null && (!Number.isInteger(input.expiresInDays) || input.expiresInDays < 1 || input.expiresInDays > MAX_EXPIRY_DAYS))
    throw new BrokerError("invalid_request", `Expiry must be 1 to ${MAX_EXPIRY_DAYS} days, or never.`);
  const unknown = input.scopes.filter((s) => s !== "read" && s !== "write" && s !== "deploy");
  if (unknown.length) throw new BrokerError("invalid_request", "Scopes are read, write and deploy.");
  const scopes = normalizeRequestedScopes(input.scopes);
  const role = await deps.roleOf(input.owner.id, input.workspaceId);
  if (role === "none") throw notFound();
  const allowed = scopesAllowedFor(role);
  const over = scopes.filter((s) => !allowed.includes(s));
  if (over.length) {
    await deps.audit(auditEvent(deps, input.workspaceId, input.owner, "api_key.create", "denied",
      `${input.owner.name} was refused an API key with ${over.join(", ")} (role ${role}).`, { name, scopes, role }));
    throw new BrokerError("role_insufficient", `Your role (${role}) cannot create a key with ${over.join(", ")}.`, "Choose only the scopes your role allows.");
  }
  const minted = mintApiKey();
  const now = deps.now();
  const expiresAt = input.expiresInDays === null ? null : new Date(now + input.expiresInDays * 86_400_000).toISOString();
  const sql = await deps.sql();
  const record = await insertApiKey(sql, { id: minted.id, workspaceId: input.workspaceId, ownerId: input.owner.id, name, scopes, secretHash: minted.secretHash, expiresAt }).catch(storeError);
  await deps.audit(auditEvent(deps, input.workspaceId, input.owner, "api_key.create", "ok",
    `${input.owner.name} created API key ${record.id} ("${name}", ${scopes.join("+")}).`, { keyId: record.id, name, scopes, expiresAt }));
  return { key: viewOf(record, role, now), secret: minted.token };
}

/** The caller's own keys in the workspace. */
export async function listOwnApiKeys(workspaceId: string, owner: Person, deps: ApiKeyDeps = defaultApiKeyDeps()): Promise<{ keys: ApiKeyView[]; role: WorkspaceRoleOrNone; allowedScopes: ApiKeyScope[] }> {
  const role = await deps.roleOf(owner.id, workspaceId);
  if (role === "none") throw notFound();
  const now = deps.now();
  const rows = await listOwnerApiKeys(await deps.sql(), workspaceId, owner.id);
  return { keys: rows.map((row) => viewOf(row, role, now)), role, allowedScopes: scopesAllowedFor(role) };
}

/** Every key in the workspace — admins only. */
export async function listAllApiKeys(workspaceId: string, actor: Person, deps: ApiKeyDeps = defaultApiKeyDeps()): Promise<{ keys: ApiKeyView[] }> {
  const role = await deps.roleOf(actor.id, workspaceId);
  if (role === "none") throw notFound();
  if (role !== "admin") throw new BrokerError("role_insufficient", "Only workspace admins can see every member's API keys.");
  const now = deps.now();
  const rows = await listWorkspaceApiKeys(await deps.sql(), workspaceId);
  const roles = new Map<string, WorkspaceRoleOrNone>();
  for (const ownerId of new Set(rows.map((r) => r.ownerId))) roles.set(ownerId, await deps.roleOf(ownerId, workspaceId));
  const keys: ApiKeyView[] = [];
  for (const row of rows) keys.push(viewOf(row, roles.get(row.ownerId) ?? "none", now, await deps.memberOf(row.ownerId, workspaceId)));
  return { keys };
}

/** Owner revokes their own key; a workspace admin revokes any key in the workspace. Takes effect on the next request. */
export async function revokeApiKeyAs(workspaceId: string, keyId: string, actor: Person, deps: ApiKeyDeps = defaultApiKeyDeps()): Promise<{ key: ApiKeyView }> {
  const role = await deps.roleOf(actor.id, workspaceId);
  if (role === "none") throw notFound();
  const sql = await deps.sql();
  const revoked = await revokeApiKey(sql, { workspaceId, id: keyId, ownerId: role === "admin" ? null : actor.id, revokedBy: actor.id });
  // Someone else's key, a key in another workspace and no key at all are the same 404.
  if (!revoked) throw notFound();
  await deps.audit(auditEvent(deps, workspaceId, actor, "api_key.revoke", "ok",
    `${actor.name} revoked API key ${revoked.id} ("${revoked.name}")${revoked.ownerId === actor.id ? "" : ` owned by ${revoked.ownerId}`}.`,
    { keyId: revoked.id, ownerId: revoked.ownerId }));
  const ownerRole = revoked.ownerId === actor.id ? role : await deps.roleOf(revoked.ownerId, workspaceId);
  return { key: viewOf(revoked, ownerRole, deps.now(), await deps.memberOf(revoked.ownerId, workspaceId)) };
}
