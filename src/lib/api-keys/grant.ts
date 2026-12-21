/**
 * The broker's view of an API key: its CURRENT grant, asked on every evaluation (like `za_` credentials), so revoke,
 * expiry and a role downgrade all apply on the very next call. `null` = no grant (the broker answers role `none`).
 */
import type { Principal } from "@/lib/controlplane/types";
import { defaultApiKeyDeps, type ApiKeyDeps } from "./deps";
import { effectiveScopes, integrationScopesFor } from "./scopes";
import { getApiKey } from "./store";
import { isApiKeyId } from "./token";

export interface ApiKeyGrant {
  scopes: string[];
  projectIds: string[];
}

/** True when this integration principal is an API key (by its id namespace) and so must be resolved here. */
export const isApiKeyPrincipal = (principal: Pick<Principal, "kind" | "integrationId">): boolean =>
  principal.kind === "integration" && isApiKeyId(principal.integrationId);

export async function apiKeyGrant(principal: Principal, workspaceId: string, deps: ApiKeyDeps = defaultApiKeyDeps()): Promise<ApiKeyGrant | null> {
  if (!isApiKeyPrincipal(principal) || principal.id !== principal.integrationId || !principal.onBehalfOf) return null;
  const key = await getApiKey(await deps.sql(), workspaceId, principal.integrationId!);
  if (!key || key.workspaceId !== workspaceId || key.ownerId !== principal.onBehalfOf || key.revokedAt) return null;
  if (key.expiresAt !== null && Date.parse(key.expiresAt) <= deps.now()) return null;
  const scopes = effectiveScopes(key.scopes, await deps.roleOf(key.ownerId, workspaceId));
  if (!scopes.length) return null;
  return { scopes: integrationScopesFor(scopes), projectIds: await deps.projectsOf(workspaceId) };
}
