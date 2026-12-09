/**
 * API key scopes and how they map onto Zenith's existing permission model.
 *
 * A key carries a subset of three coarse scopes. At request time the key's EFFECTIVE scopes are its stored scopes
 * intersected with what the owner's CURRENT workspace role allows, so a key can never exceed its creator and a role
 * downgrade shrinks it immediately (no key row is rewritten). The broker then still applies the owner's role itself
 * (`principal.onBehalfOf`), so there are two independent ceilings.
 *
 * Mapping onto the capability catalog's integration scopes (`src/lib/capabilities/catalog.ts` `integrationScope`):
 *   read   → read, logs                         observe: operations, environments, resources, logs, spend
 *   write  → + plan                             propose: plans, placement, proposals (nothing is applied)
 *   deploy → + write, publish                   change: deploy, apply, restart, cancel and every other mutating capability
 * The catalog gates every mutating capability (deploys included) on its `write` scope, so `deploy` is the key scope that
 * grants it; `write` stops at planning.
 */
export type ApiKeyScope = "read" | "write" | "deploy";
export type WorkspaceRoleOrNone = "viewer" | "editor" | "admin" | "none";

export const API_KEY_SCOPES: readonly ApiKeyScope[] = ["read", "write", "deploy"];

const ROLE_CEILING: Record<WorkspaceRoleOrNone, readonly ApiKeyScope[]> = {
  none: [],
  viewer: ["read"],
  editor: ["read", "write", "deploy"],
  admin: ["read", "write", "deploy"],
};

const INTEGRATION_SCOPES: Record<ApiKeyScope, readonly string[]> = {
  read: ["read", "logs"],
  write: ["plan"],
  deploy: ["write", "publish"],
};

export const isApiKeyScope = (value: unknown): value is ApiKeyScope =>
  value === "read" || value === "write" || value === "deploy";

/** What a person holding `role` may put on a new key. */
export const scopesAllowedFor = (role: WorkspaceRoleOrNone): ApiKeyScope[] => [...ROLE_CEILING[role]];

/** Stored scopes capped by the owner's current role, in canonical order. `read` is the floor: no read, no access. */
export function effectiveScopes(stored: readonly string[], role: WorkspaceRoleOrNone): ApiKeyScope[] {
  const ceiling = ROLE_CEILING[role];
  const out = API_KEY_SCOPES.filter((scope) => stored.includes(scope) && ceiling.includes(scope));
  return out.includes("read") ? out : [];
}

/** Key scopes → the integration scopes the capability broker understands. */
export function integrationScopesFor(scopes: readonly ApiKeyScope[]): string[] {
  const out: string[] = [];
  for (const scope of API_KEY_SCOPES) if (scopes.includes(scope)) out.push(...INTEGRATION_SCOPES[scope]);
  return out;
}

/** Canonical, de-duplicated scopes from user input; `read` is always included. */
export function normalizeRequestedScopes(input: readonly string[]): ApiKeyScope[] {
  const wanted = new Set(input.filter(isApiKeyScope));
  wanted.add("read");
  return API_KEY_SCOPES.filter((scope) => wanted.has(scope));
}
