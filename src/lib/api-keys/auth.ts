/**
 * API key bearer authentication for `/api/platform/v1` — the one module the bearer path calls for `zk_` tokens.
 *
 * Touch points (kept deliberately small, see docs/fixes/2026-12-09/api-keys.md):
 *   - `src/app/api/platform/v1/_lib/principal.ts` routes `Bearer zk_…` here, before the `za_` agent-credential path.
 *   - `src/lib/capabilities/product-adapters.ts` and `current-integration-grants.ts` ask `apiKeyGrant()` (grant.ts) for
 *     the key's CURRENT grant on every broker call, so revocation, expiry and role changes apply to the next request.
 *
 * Order of checks, each refusal a 401 unless noted (no partial information leaks: an unknown id, a wrong secret, a
 * revoked key and an expired key all answer the same body):
 *   1. token shape; 2. row exists and sha256(token) matches (constant time); 3. not revoked; 4. not expired;
 *   5. a named workspace must be the key's own (404, same as any foreign workspace); 6. per-key rate limit (429);
 *   7. the owner still holds a role that leaves the key at least `read` (401).
 * Every denial on a real key (3–7) writes an `api_key.use_denied` audit entry, throttled per key and reason.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import type { Principal } from "@/lib/controlplane/types";
import { BrokerError, notFound } from "@/lib/capabilities/errors";
import { defaultApiKeyDeps, type ApiKeyDeps } from "./deps";
import { effectiveScopes, type ApiKeyScope } from "./scopes";
import { findApiKeyById, touchApiKey, type ApiKeyRecord } from "./store";
import { hashApiKey, parseApiKeyAuthorization, sameHash } from "./token";

export { isApiKeyAuthorization } from "./token";

export interface ApiKeyCaller {
  principal: Principal;
  workspaceId: string;
  via: "bearer";
  apiKey: { id: string; scopes: ApiKeyScope[] };
}

const INVALID = (): BrokerError =>
  new BrokerError("unauthenticated", "The API key is invalid, expired or revoked.", "Create a new key under Account → API keys.");

/** One denial audit per key and reason per minute: a leaked revoked key hammering the API cannot flood the log. */
const lastDenialAudit = new Map<string, number>();
const DENIAL_AUDIT_INTERVAL_MS = 60_000;

async function auditDenied(deps: ApiKeyDeps, key: ApiKeyRecord, reason: string, ip: string | null): Promise<void> {
  const now = deps.now();
  const slot = `${key.id}:${reason}`;
  if ((lastDenialAudit.get(slot) ?? 0) > now - DENIAL_AUDIT_INTERVAL_MS) return;
  lastDenialAudit.set(slot, now);
  if (lastDenialAudit.size > 10_000) lastDenialAudit.clear();
  try {
    await deps.audit({
      id: randomUUID(),
      ts: new Date(now).toISOString(),
      workspaceId: key.workspaceId,
      actor: { type: "system", id: key.id, name: `API key ${key.name}` },
      actionId: "api_key.use_denied",
      input: { keyId: key.id, ownerId: key.ownerId, reason, ip },
      result: "denied",
      summary: `API key ${key.id} ("${key.name}") was refused: ${reason}.`,
    });
  } catch {
    // An audit outage must not turn a refusal into something else; the refusal stands.
  }
}

/** Test hook. */
export function resetApiKeyAuthStateForTests(): void {
  lastDenialAudit.clear();
}

/**
 * The client address to record as `last_used_ip`. Informational only — never an authorization input. The operator's
 * trusted proxy header wins (ZENITH_OPS_TRUSTED_IP_HEADER); otherwise the LAST `x-forwarded-for` hop, which is the one
 * the nearest proxy (or Next itself) appended rather than one the client wrote.
 */
export function clientIpOf(req: Pick<NextRequest, "headers">): string | null {
  const trusted = process.env.ZENITH_OPS_TRUSTED_IP_HEADER?.trim().toLowerCase();
  if (trusted && ["x-forwarded-for", "x-real-ip", "x-vercel-forwarded-for"].includes(trusted)) {
    const value = req.headers.get(trusted)?.split(",")[0]?.trim();
    if (value) return value.slice(0, 64);
  }
  const hops = req.headers.get("x-forwarded-for")?.split(",").map((h) => h.trim()).filter(Boolean);
  const last = hops?.[hops.length - 1] ?? req.headers.get("x-real-ip")?.trim();
  return last ? last.slice(0, 64) : null;
}

/**
 * `callerOf` runs twice per platform request (route()'s integration gate, then the handler). One verdict per request
 * object, so the rate limit, the denial audit and the last-used write each happen once per HTTP request.
 */
const perRequest = new WeakMap<object, { authorization: string; named: string | undefined; verdict: Promise<ApiKeyCaller> }>();

export function authenticateApiKey(
  req: Pick<NextRequest, "headers">,
  authorization: string,
  namedWorkspace: string | undefined,
  deps?: ApiKeyDeps
): Promise<ApiKeyCaller> {
  const cached = perRequest.get(req);
  if (cached && cached.authorization === authorization && cached.named === namedWorkspace) return cached.verdict;
  const verdict = verifyApiKey(req, authorization, namedWorkspace, deps ?? defaultApiKeyDeps());
  perRequest.set(req, { authorization, named: namedWorkspace, verdict });
  return verdict;
}

async function verifyApiKey(
  req: Pick<NextRequest, "headers">,
  authorization: string,
  namedWorkspace: string | undefined,
  deps: ApiKeyDeps
): Promise<ApiKeyCaller> {
  const parsed = parseApiKeyAuthorization(authorization);
  if (!parsed) throw INVALID();
  const sql = await deps.sql();
  const key = await findApiKeyById(sql, parsed.id);
  if (!key || !sameHash(key.secretHash, hashApiKey(parsed.token))) throw INVALID();
  const ip = clientIpOf(req);
  if (key.revokedAt) {
    await auditDenied(deps, key, "revoked", ip);
    throw INVALID();
  }
  if (key.expiresAt !== null && Date.parse(key.expiresAt) <= deps.now()) {
    await auditDenied(deps, key, "expired", ip);
    throw INVALID();
  }
  if (namedWorkspace !== undefined && namedWorkspace !== key.workspaceId) {
    await auditDenied(deps, key, "other workspace", ip);
    throw notFound();
  }
  try {
    await deps.rateLimit(key.id);
  } catch (error) {
    await auditDenied(deps, key, "rate limited", ip);
    throw error;
  }
  const role = await deps.roleOf(key.ownerId, key.workspaceId);
  const scopes = effectiveScopes(key.scopes, role);
  if (!scopes.length) {
    await auditDenied(deps, key, role === "none" ? "owner is no longer a member" : "owner's role allows no scope", ip);
    throw INVALID();
  }
  // Best-effort: a diagnostics write never denies a request (audit L1: REST use now records last_used).
  await touchApiKey(sql, key.workspaceId, key.id, ip).catch(() => undefined);
  return {
    principal: { kind: "integration", id: key.id, name: `API key ${key.name}`, integrationId: key.id, onBehalfOf: key.ownerId },
    workspaceId: key.workspaceId,
    via: "bearer",
    apiKey: { id: key.id, scopes },
  };
}
