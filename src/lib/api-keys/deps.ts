/**
 * What the API key service needs from the rest of Zenith, injected so tests can run it against PGlite with a fake role
 * table and a captured audit log. `defaultApiKeyDeps()` wires the real ones lazily.
 */
import type { Sql } from "@/lib/controlplane/types";
import type { AuditEvent } from "@/lib/domain/types";
import type { WorkspaceRoleOrNone } from "./scopes";

export interface ApiKeyDeps {
  sql: () => Promise<Sql>;
  /** The person's CURRENT role in the workspace, read now (never a cached snapshot). */
  roleOf: (userId: string, workspaceId: string) => Promise<WorkspaceRoleOrNone>;
  /** Display details for owners in the admin inventory; best-effort. */
  memberOf: (userId: string, workspaceId: string) => Promise<{ name?: string; email?: string } | undefined>;
  /** Projects in the workspace, for the grant's project list (a key spans its workspace). */
  projectsOf: (workspaceId: string) => Promise<string[]>;
  audit: (event: AuditEvent) => Promise<void>;
  /** Per-key fixed-window limiter; throws a 429 error when exhausted. */
  rateLimit: (keyId: string) => Promise<void>;
  now: () => number;
}

/** Requests per key per minute. Override with ZENITH_API_KEY_RATE_LIMIT (1..100000). */
export function apiKeyRateLimitPerMinute(): number {
  const raw = Number(process.env.ZENITH_API_KEY_RATE_LIMIT);
  return Number.isInteger(raw) && raw >= 1 && raw <= 100_000 ? raw : 300;
}

export function defaultApiKeyDeps(): ApiKeyDeps {
  return {
    sql: async () => (await import("@/lib/controlplane/db")).platformDb(),
    roleOf: async (userId, workspaceId) => {
      const { currentProductRoleResolver } = await import("@/lib/capabilities/current-product-roles");
      try {
        const access = await currentProductRoleResolver().resolve({ kind: "user", id: userId, name: userId }, workspaceId);
        return access.role;
      } catch {
        return "none";
      }
    },
    memberOf: async (userId, workspaceId) => {
      try {
        const { db } = await import("@/lib/db/store");
        const member = db().members.find((m) => m.workspaceId === workspaceId && m.id === userId);
        return member ? { name: member.name, email: member.email } : undefined;
      } catch {
        return undefined;
      }
    },
    projectsOf: async (workspaceId) => {
      const { db } = await import("@/lib/db/store");
      return db().projects.filter((p) => p.workspaceId === workspaceId).map((p) => p.id);
    },
    audit: async (event) => {
      const { appendAuditAsync } = await import("@/lib/db/store");
      await appendAuditAsync(event);
    },
    rateLimit: async (keyId) => {
      const { linkRateLimit } = await import("@/lib/agent-access/authority");
      const { AgentError } = await import("@/lib/agent-access/security");
      try {
        await linkRateLimit("api_key", keyId, { limit: apiKeyRateLimitPerMinute(), windowMs: 60_000 });
      } catch (error) {
        if (error instanceof AgentError) throw error;
        // The file-store limiter throws a plain Error when the window is full; anything else is an outage. Both refuse.
        if (error instanceof Error && /limit reached/i.test(error.message)) throw new AgentError("rate_limited", "Request limit reached for this API key; retry later.", 429);
        throw new AgentError("policy_unavailable", "The API key rate limiter is unavailable, so the request was refused.", 503);
      }
    },
    now: () => Date.now(),
  };
}
