import type { ProviderConnection } from "../credentials/types";
import type { ComputeProvider } from "./types";

export type AccountTargets = Partial<Record<ComputeProvider, string>>;
export function canonicalComputeAccount(provider: ComputeProvider, value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  if (provider === "aws") return /^\d{12}$/.test(value) ? value : undefined;
  if (provider === "gcp") return /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(value) ? value : undefined;
  return /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value) ? value.toLowerCase() : undefined;
}

export function verifiedComputeAccount(c: ProviderConnection): string | undefined {
  const config = c.config;
  if (!c.verifiedAt || c.revokedAt || c.status !== "verified" || config.mode === "runner") return undefined;
  if (config.provider === "aws" && config.mode !== "static_dev" && !config.endpoint) return canonicalComputeAccount("aws", config.accountId);
  if (config.provider === "azure" && (!config.cloud || config.cloud === "public")) return canonicalComputeAccount("azure", config.subscriptionId);
  if (config.provider === "gcp") return canonicalComputeAccount("gcp", config.projectId);
}

/** A bound environment takes precedence. Alternative clouds require one unambiguous verified account. */
export function resolveComputeAccounts(workspaceId: string, environmentConnection: {
  id: string; platformConnectionId?: string; provider?: string; revokedAt?: string;
} | undefined, connections: readonly { workspaceId: string; provider: string; verified: boolean; connectionId?: string; legacyConnectionId?: string; accountId?: string }[]): AccountTargets {
  const owning = connections.filter(c => c.workspaceId === workspaceId);
  const bound = environmentConnection ? owning.filter(c => c.connectionId === environmentConnection.id || c.legacyConnectionId === environmentConnection.id ||
    (environmentConnection.platformConnectionId !== undefined && c.connectionId === environmentConnection.platformConnectionId)) : [];
  // A deleted primary of unknown provider must never silently adopt another account.
  if (environmentConnection?.id && !environmentConnection.provider && !bound.length) return {};
  if (new Set(bound.map(c => c.provider)).size > 1) return {};
  const targets: AccountTargets = {};
  for (const provider of ["aws", "gcp", "azure"] as const) {
    const isBound = environmentConnection?.provider === provider || bound.some(c => c.provider === provider);
    if (isBound && environmentConnection?.revokedAt) continue;
    const candidates = (isBound ? bound : owning).filter(c => c.provider === provider && c.verified);
    const accounts = new Set(candidates.map(c => canonicalComputeAccount(provider, c.accountId)));
    if (accounts.size === 1) {
      const [account] = accounts;
      if (account) targets[provider] = account;
    }
  }
  return targets;
}
