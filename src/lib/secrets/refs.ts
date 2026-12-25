/** Browser-safe secret-reference helpers. No store, crypto, filesystem or env imports. */
import type { ResourceGraph } from "@/lib/resources/types";

export const VAULT_PREFIX = "vault:";

export const isVaultRef = (ref: string): boolean => ref.startsWith(VAULT_PREFIX);

export function vaultRef(projectId: string, serviceId: string, key: string): string {
  return `${VAULT_PREFIX}${projectId}/${serviceId}/${key}`;
}

export interface VaultRefParts {
  key: string;
  projectId?: string;
  serviceId?: string;
  legacy: boolean;
}

export function parseVaultRef(ref: string): VaultRefParts | undefined {
  if (!isVaultRef(ref)) return undefined;
  const parts = ref.slice(VAULT_PREFIX.length).split("/");
  if (parts.length === 1) return { key: parts[0], legacy: true };
  if (parts.length === 3)
    return { projectId: parts[0], serviceId: parts[1], key: parts[2], legacy: false };
  return { key: parts[parts.length - 1], legacy: false };
}

/**
 * What a person reads when a service on AWS names a secret outside Zenith's store. The same words at review, at
 * graph validation and in the compiler, so a refusal never surfaces as an internal reference error.
 */
export const providerSecretMessage = (service: string, keys: readonly string[]): string =>
  `"${service}" reads ${keys.join(", ")} from a secret in your cloud account. Services on AWS can only use secrets stored in Zenith. ` +
  `Store the value for ${keys.join(", ")} in Zenith, then review again.`;

/** One message per AWS service or job of `graph` that reads a secret Zenith does not store. */
export function providerSecretProblems(graph: Pick<ResourceGraph, "nodes" | "edges">): string[] {
  const nodes = new Map(graph.nodes.map((n) => [n.address, n]));
  const keys = new Map<string, Set<string>>();
  for (const e of graph.edges) {
    if (e.relation !== "reads_secret" || nodes.get(e.to)?.ownership === "managed") continue;
    const reader = nodes.get(e.from);
    if (reader?.provider !== "aws" || reader.ownership !== "managed" || (reader.kind !== "container_service" && reader.kind !== "scheduled_job")) continue;
    keys.set(e.from, (keys.get(e.from) ?? new Set()).add(e.detail ?? "a value"));
  }
  return [...keys].map(([address, names]) => providerSecretMessage(address.slice(address.indexOf("/") + 1), [...names].sort()));
}
