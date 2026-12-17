/** Read-side adaptation of stored portability evidence. No database or network writes. */
import { bindingEnv } from "@/lib/domain/graph";
import type { AnyManifest, Environment, Resource } from "@/lib/domain/types";
import type { PortabilityExport, PortabilityRestore } from "@/lib/controlplane/db/repos/portability";
import { resolvePolicies } from "@/lib/resources/manifest-v2";

export type BackupScope = { workspaceId: string; projectId: string; environmentId: string };
export type VerifiedExport = Pick<PortabilityExport, "id" | "workspaceId" | "projectId" | "environmentId" | "operationId" | "resourceId" | "kind" | "address" | "byteSize" | "verifiedAt" | "contentDigest">;
export type RestoreReceipt = Pick<PortabilityRestore, "id" | "workspaceId" | "projectId" | "environmentId" | "operationId" | "exportId" | "targetResourceId" | "targetAddress" | "kind" | "status" | "expectedContentDigest" | "observedContentDigest" | "verifiedAt">;
export interface PortabilityEvidence {
  environmentId: string;
  exports: VerifiedExport[];
  restores: RestoreReceipt[];
  truncated: boolean;
}
interface Attribute {
  state: string;
  value?: unknown;
}
export interface BackupResourceRow {
  id: string;
  node: { address: string; kind: string; origin: string[]; provider: string; ownership: string };
  observation?: {
    address: string;
    presence: string;
    simulated: boolean;
    observedAt: string;
    attributes: Record<string, Attribute>;
  };
}
export interface BackupResourcePage { environmentId: string; rows: BackupResourceRow[]; nextCursor?: string }

const hex = /^[a-f0-9]{64}$/i;
const validTime = (at: string) => typeof at === "string" && Number.isFinite(Date.parse(at));
const scoped = (row: { workspaceId: string; projectId?: string; environmentId: string }, scope: BackupScope) =>
  row.workspaceId === scope.workspaceId && row.projectId === scope.projectId && row.environmentId === scope.environmentId;

/** Match a platform resource via the original immutable manifest node ID, never a display name alone. */
export function matchingDatabase(rows: BackupResourcePage | undefined, environmentId: string, resource: Resource | undefined) {
  if (!resource || rows?.environmentId !== environmentId || !Array.isArray(rows.rows)) return undefined;
  const exact = rows.rows.filter(r => r.node?.kind === resource.kind && Array.isArray(r.node.origin) &&
    r.node.origin.length === 1 && r.node.origin[0] === resource.id);
  return exact.length === 1 && !rows.nextCursor ? exact[0] : undefined;
}

export function backupPolicyView(draft: AnyManifest, deployed: AnyManifest | undefined, row: BackupResourceRow | undefined) {
  const observed = row?.observation;
  const actual = observed && observed.address === row?.node.address && observed.presence === "present" && observed.simulated === false && validTime(observed.observedAt)
    ? observed : undefined;
  const attr = row?.node.provider === "aws" ? actual?.attributes?.backupRetentionPeriod
    : row?.node.provider === "azure" ? actual?.attributes?.backupRetentionDays : undefined;
  const retention = attr?.state === "known" && typeof attr.value === "number" && Number.isInteger(attr.value) && attr.value >= 0
    ? { days: attr.value, observedAt: actual!.observedAt }
    : undefined;
  return {
    draft: resolvePolicies(draft).backup,
    deployed: deployed ? resolvePolicies(deployed).backup : undefined,
    retention,
  };
}

/** Only completed export rows with the exact source resource and owning project/env are data points. */
export function verifiedDatabaseExports(evidence: PortabilityEvidence | undefined, row: BackupResourceRow | undefined, scope: BackupScope): VerifiedExport[] {
  if (!row || evidence?.environmentId !== scope.environmentId || !Array.isArray(evidence.exports)) return [];
  return evidence.exports.filter(e => scoped(e, scope) && e.resourceId === row.id &&
    e.address === row.node.address && e.kind === row.node.kind && hex.test(e.contentDigest) &&
    Number.isSafeInteger(e.byteSize) && e.byteSize >= 0 && validTime(e.verifiedAt))
    .sort((a, b) => b.verifiedAt.localeCompare(a.verifiedAt));
}

export function exportStatus(points: readonly VerifiedExport[], backupId: string | undefined) {
  const point = points.find(e => e.id === backupId);
  // A missing row is not a pending upload, and the backend does not expose
  // subsequent retention or a current download confirmation here.
  return point ? { point, state: "verified" as const } : undefined;
}

export function readbackVerdict(point: VerifiedExport, restore: RestoreReceipt): "verified" | "mismatch" | undefined {
  if (!hex.test(restore.expectedContentDigest) || !hex.test(restore.observedContentDigest) ||
    restore.expectedContentDigest !== point.contentDigest || !validTime(restore.verifiedAt)) return undefined;
  const equal = restore.expectedContentDigest === restore.observedContentDigest;
  return equal && restore.status === "verified" ? "verified"
    : !equal && restore.status === "mismatch" ? "mismatch" : undefined;
}

export function matchingCopyReceipts(evidence: PortabilityEvidence | undefined, scope: BackupScope, points: readonly VerifiedExport[]) {
  if (evidence?.environmentId !== scope.environmentId || !Array.isArray(evidence.restores)) return [];
  return evidence.restores.flatMap(record => {
    const point = points.find(p => p.id === record.exportId);
    if (!point || !scoped(record, scope) || point.kind !== record.kind ||
      record.targetResourceId === point.resourceId || record.targetAddress === point.address) return [];
    const verdict = readbackVerdict(point, record);
    return verdict ? [{ record, point, verdict }] : [];
  });
}

export function draftCopyName(resourceName: string, manifest: AnyManifest, live?: AnyManifest) {
  const taken = new Set([...manifest.services, ...manifest.resources, ...(live?.services ?? []), ...(live?.resources ?? [])].map(n => n.name));
  for (let i = 0; i <= taken.size; i++) {
    const suffix = i ? `-restore-${i + 1}` : "-restore";
    const proposed = resourceName.slice(0, 31 - suffix.length).replace(/-+$/, "") + suffix;
    if (!taken.has(proposed)) return proposed;
  }
  return undefined;
}

/**
 * Cutover is review only: even a verified import is not a health check for
 * an app. This records binding names, not contents, and keeps loss/alias
 * limitations visible. There is no persisted switch request to withdraw.
 */
export function restoreCutoverReview(input: {
  manifest: AnyManifest; source: Resource; target: Resource; serviceId: string;
  environment: Pick<Environment, "name" | "class">;
}) {
  const { manifest, source, target, serviceId, environment } = input;
  if (source.id === target.id || source.kind !== "postgres" || target.kind !== "postgres" || target.ownership !== "managed") return undefined;
  const app = manifest.services.find(s => s.id === serviceId);
  if (!app) return undefined;
  const before = manifest.bindings.filter(b => b.from === app.id && b.to === source.id && b.capability === "sql");
  if (before.length !== 1 || manifest.bindings.some(b => b.from === app.id && b.to === target.id)) return undefined;
  const fromKeys = bindingEnv(manifest, before[0]).map(f => f.key);
  const proposedKeys = bindingEnv(manifest, { ...before[0], to: target.id }).map(f => f.key);
  if (!fromKeys.length || !proposedKeys.length) return undefined;
  return {
    service: app.name,
    current: source.name,
    proposed: target.name,
    fromKeys,
    proposedKeys,
    keysChange: fromKeys.some((key, i) => key !== proposedKeys[i]),
    production: environment.class === "production",
    environment: environment.name,
    blocked: "No approved cutover is recorded. Before a switch, review app compatibility, stable connection keys, how writes after the export will be reconciled, and a separate reviewed deployment.",
  };
}
