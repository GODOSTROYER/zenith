/**
 * Pure presentation helpers for workspace API keys — labels, descriptions and
 * request shaping shared by the account card and the workspace inventory.
 * No React, no fetch, no clock reads: every time-dependent helper takes `now`.
 */

export type ApiKeyScope = "read" | "write" | "deploy";
export type ApiKeyStatus = "active" | "expired" | "revoked";
export type WorkspaceRole = "viewer" | "editor" | "admin";

/** The key as `/api/platform/v1/api-keys` returns it. */
export interface ApiKeyView {
  id: string;
  name: string;
  /** public, non-secret prefix such as `zk_7HQ2M4XPA9KD3T` */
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
  status: ApiKeyStatus;
}

export const API_KEYS_PATH = "/api/platform/v1/api-keys";
export const NAME_MAX = 64;

/** Display order: each scope includes the ones before it. */
export const SCOPE_ORDER: readonly ApiKeyScope[] = ["read", "write", "deploy"];

const SCOPE_LABEL: Record<ApiKeyScope, string> = {
  read: "Read",
  write: "Write",
  deploy: "Deploy",
};

const SCOPE_DESCRIPTION: Record<ApiKeyScope, string> = {
  read: "Read-only access to operations, environments and logs.",
  write: "Also create plans and proposals. Nothing is applied.",
  deploy: "Also apply changes and deploy.",
};

const ROLE_LABEL: Record<WorkspaceRole, string> = {
  viewer: "Viewer",
  editor: "Editor",
  admin: "Admin",
};

const STATUS_LABEL: Record<ApiKeyStatus, string> = {
  active: "Active",
  expired: "Expired",
  revoked: "Revoked",
};

export function scopeLabel(scope: ApiKeyScope): string {
  return SCOPE_LABEL[scope] ?? scope;
}

export function scopeDescription(scope: ApiKeyScope): string {
  return SCOPE_DESCRIPTION[scope] ?? "";
}

export function roleLabel(role: WorkspaceRole | null | undefined): string {
  return role ? ROLE_LABEL[role] ?? role : "No role";
}

export function statusLabel(status: ApiKeyStatus): string {
  return STATUS_LABEL[status] ?? status;
}

/** Chip tone per status. Only an active key earns the success colour. */
export function statusTone(status: ApiKeyStatus): "ok" | "neutral" {
  return status === "active" ? "ok" : "neutral";
}

/** Scopes in canonical order, deduplicated, ignoring anything unknown. */
export function orderScopes(scopes: readonly string[]): ApiKeyScope[] {
  return SCOPE_ORDER.filter((s) => scopes.includes(s));
}

/**
 * Scopes the key was created with that the owner's current role no longer allows. Only an active key is "limited by
 * role": a revoked or expired key has no effective scopes at all, and its status already says why.
 */
export function cappedScopes(key: Pick<ApiKeyView, "scopes" | "effectiveScopes"> & { status?: ApiKeyView["status"] }): ApiKeyScope[] {
  if (key.status !== undefined && key.status !== "active") return [];
  return orderScopes(key.scopes).filter((s) => !key.effectiveScopes.includes(s));
}

/**
 * Toggle a scope in a selection. Read is always kept; scopes are cumulative,
 * so choosing deploy also chooses write and dropping write drops deploy.
 */
export function toggleScope(
  selected: readonly ApiKeyScope[],
  scope: ApiKeyScope,
  on: boolean
): ApiKeyScope[] {
  if (scope === "read") return orderScopes(["read", ...selected]);
  const rank = SCOPE_ORDER.indexOf(scope);
  const next = new Set<ApiKeyScope>(selected);
  next.add("read");
  if (on) SCOPE_ORDER.slice(0, rank + 1).forEach((s) => next.add(s));
  else SCOPE_ORDER.slice(rank).forEach((s) => next.delete(s));
  return orderScopes([...next]);
}

/** Why a scope cannot be chosen, or undefined when it can. */
export function scopeDisabledReason(
  scope: ApiKeyScope,
  allowedScopes: readonly ApiKeyScope[],
  role: WorkspaceRole | null | undefined
): string | undefined {
  if (scope === "read") return "Every key can read. Read access cannot be removed.";
  if (allowedScopes.includes(scope)) return undefined;
  return `Your role (${roleLabel(role)}) cannot create keys with ${scopeLabel(scope).toLowerCase()} access. Ask a workspace admin to change your role.`;
}

export const EXPIRY_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "7", label: "7 days" },
  { value: "30", label: "30 days" },
  { value: "90", label: "90 days" },
  { value: "365", label: "1 year" },
  { value: "never", label: "Never" },
];

export const DEFAULT_EXPIRY = "90";

/** The Select value to the request's `expiresInDays` (null means never). */
export function expiryDays(value: string): number | null {
  if (value === "never") return null;
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : Number(DEFAULT_EXPIRY);
}

/** The name the server will store, or the reason it would be refused. */
export function validateName(raw: string): { name: string; error?: string } {
  const name = raw.trim();
  if (!name) return { name, error: "Give the key a name so you can recognise it later." };
  if (name.length > NAME_MAX)
    return { name, error: `Keep the name to ${NAME_MAX} characters or fewer.` };
  return { name };
}

const DAY_MS = 86_400_000;

/**
 * The expiry column. `fmt` formats an absolute date (injected so the helper
 * stays locale-independent and testable).
 */
export function expiryLabel(
  key: Pick<ApiKeyView, "expiresAt" | "status">,
  now: number,
  fmt: (iso: string) => string
): string {
  if (!key.expiresAt) return "Never";
  const at = new Date(key.expiresAt).getTime();
  if (Number.isNaN(at)) return "Unknown";
  if (at <= now || key.status === "expired") return `Expired ${fmt(key.expiresAt)}`;
  const days = Math.ceil((at - now) / DAY_MS);
  if (days <= 1) return "Within a day";
  if (days <= 30) return `In ${days} days`;
  return fmt(key.expiresAt);
}

/** Whose key it is, for the admin inventory. */
export function ownerLabel(key: Pick<ApiKeyView, "ownerName" | "ownerEmail">): string {
  return key.ownerName?.trim() || key.ownerEmail?.trim() || "Unknown member";
}

/** Active keys first, then newest first. */
export function sortKeys<T extends Pick<ApiKeyView, "status" | "createdAt">>(keys: readonly T[]): T[] {
  return [...keys].sort((a, b) => {
    const live = Number(b.status === "active") - Number(a.status === "active");
    if (live) return live;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

/** A ready-to-run request that proves the key works. */
export function curlExample(origin: string, secret: string): string {
  return `curl -H "Authorization: Bearer ${secret}" ${origin.replace(/\/+$/, "")}/api/platform/v1/operations`;
}
