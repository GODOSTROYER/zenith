import type { Environment, EnvVar, Revision, Service } from "@/lib/domain/types";

export type ManifestConfigEntryType = "variable" | "secret-reference";
export type ManifestConfigOperation = "added" | "changed" | "removed";
export interface ServiceConfigChange {
  key: string;
  operation: ManifestConfigOperation;
  before?: ManifestConfigEntryType;
  after?: ManifestConfigEntryType;
}
export type ServiceConfigComparison =
  | { kind: "unknown-environment" }
  | { kind: "no-revision" }
  | { kind: "unavailable"; reason?: "conflicting-entries" | "invalid-snapshot" }
  | { kind: "new-service"; number: number }
  | { kind: "compared"; number: number; added: number; changed: number; removed: number; changes: readonly ServiceConfigChange[]; omitted: number };

/** A displayed key is an identifier, never arbitrary manifest text, a locator or a literal. */
export function isManifestConfigKey(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128
    && /^[A-Za-z_][A-Za-z0-9_]*$/.test(value)
    // These unusually specific formats are credentials, not descriptive keys such as GITHUB_TOKEN.
    && !/^(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|(?:AKIA|ASIA)[A-Z0-9]{16}|[sr]k_(?:live|test)_[A-Za-z0-9]{12,}|sb_secret_[A-Za-z0-9_]{16,})$/.test(value)
    && !([32, 40, 64, 96, 128].includes(value.length) && /^(?=.*[a-f])(?=.*[0-9])[a-f0-9]+$/i.test(value));
}

/** Compact scope labels omit account identifiers, descriptions, URLs and recognizable credential material. */
export function manifestScopeLabel(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const text = value.trim();
  return /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,63}$/.test(text)
    && !/(?:\b(?:AKIA|ASIA)[A-Z\d]{16}\b|(?:^|\s)(?:sk[-_]|gh[pousr]_|github_pat_|sb_secret_)\S+|[\da-f]{32}|\d{12})/i.test(text) ? text : fallback;
}

const MAX_NAMED_CHANGES = 1000;
type Entry = { type: ManifestConfigEntryType; content: string };

function indexEntries(entries: EnvVar[]): Map<string, Entry> | undefined {
  if (!Array.isArray(entries)) return undefined;
  const index = new Map<string, Entry>();
  for (const entry of entries) {
    if (!entry || !isManifestConfigKey(entry.key) || index.has(entry.key)) return undefined;
    const literal = typeof entry.value === "string";
    const reference = typeof entry.secretRef === "string" && entry.secretRef.trim().length > 0;
    // Never resolve (or disclose) a stored secret, or silently choose a winner for malformed entries.
    if (literal === reference || (!literal && entry.value !== undefined) || (!reference && entry.secretRef !== undefined)) return undefined;
    index.set(entry.key, literal ? {type: "variable", content: entry.value!} : {type: "secret-reference", content: entry.secretRef!});
  }
  return index;
}

/** Server-side projection of one draft service vs its immutable baseline. Private cell contents never leave the index. */
export function serviceConfigComparison(
  projectId: string,
  env: Pick<Environment, "projectId" | "deployedRevisionId"> | undefined,
  service: Pick<Service, "id" | "env">,
  revision: Pick<Revision, "id" | "projectId" | "number" | "manifest"> | undefined,
): ServiceConfigComparison {
  if (!env || env.projectId !== projectId) return { kind: "unknown-environment" };
  if (!env.deployedRevisionId) return { kind: "no-revision" };
  if (!revision || revision.id !== env.deployedRevisionId || revision.projectId !== projectId) return { kind: "unavailable" };
  if (!service?.id || !Number.isSafeInteger(revision.number) || revision.number < 0 || !Array.isArray(revision.manifest?.services)) {
    return { kind: "unavailable", reason: "invalid-snapshot" };
  }
  const matches = revision.manifest.services.filter(candidate => candidate?.id === service.id);
  if (matches.length > 1) return { kind: "unavailable", reason: "invalid-snapshot" };
  const after = indexEntries(service.env);
  if (!after) return { kind: "unavailable", reason: "conflicting-entries" };
  if (!matches.length) return { kind: "new-service", number: revision.number };
  const before = indexEntries(matches[0]!.env);
  if (!before) return { kind: "unavailable", reason: "conflicting-entries" };

  let added = 0, changed = 0, removed = 0;
  const changes: ServiceConfigChange[] = [];
  // Identifier order is stable across runtimes/locales; the cap applies to names, not the three exact counts.
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort();
  for (const key of keys) {
    const old = before.get(key), next = after.get(key);
    let row: ServiceConfigChange;
    if (!old && next) { added++; row = { key, operation: "added", after: next.type }; }
    else if (old && !next) { removed++; row = { key, operation: "removed", before: old.type }; }
    else if (old && next && (old.type !== next.type || old.content !== next.content)) {
      changed++; row = { key, operation: "changed", before: old.type, after: next.type };
    } else continue;
    if (changes.length < MAX_NAMED_CHANGES) changes.push(row);
  }
  return { kind: "compared", number: revision.number, added, changed, removed, changes, omitted: added + changed + removed - changes.length };
}
