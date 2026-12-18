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
const nonempty = (s: string) => typeof s === "string" && s.trim().length > 0;
const scoped = (row: { workspaceId: string; projectId?: string; environmentId: string }, scope: BackupScope) =>
  nonempty(scope.workspaceId) && nonempty(scope.projectId) && nonempty(scope.environmentId) &&
  row.workspaceId === scope.workspaceId && row.projectId === scope.projectId && row.environmentId === scope.environmentId;

/** A conflicting identity is not resolved by selecting whichever record arrived first. */
function uniqueIds<T extends { id: string }>(rows: readonly T[]): T[] {
  const counts = new Map<string, number>();
  for (const row of rows) if (row && nonempty(row.id)) counts.set(row.id, (counts.get(row.id) ?? 0) + 1);
  return rows.filter(row => row && counts.get(row.id) === 1);
}

/** Match a platform resource via the original immutable manifest node ID, never a display name alone. */
export function matchingDatabase(rows: BackupResourcePage | undefined, environmentId: string, resource: Resource | undefined) {
  if (!resource || !nonempty(environmentId) || rows?.environmentId !== environmentId ||
    !Array.isArray(rows.rows) || rows.nextCursor) return undefined;
  const exact = rows.rows.filter(r => r?.node?.kind === resource.kind && Array.isArray(r.node.origin) &&
    r.node.origin.length === 1 && r.node.origin[0] === resource.id);
  if (exact.length !== 1 || !nonempty(exact[0].id) || !nonempty(exact[0].node.address)) return undefined;
  const found = exact[0];
  return rows.rows.filter(r => r?.id === found.id || r?.node?.address === found.node.address).length === 1 ? found : undefined;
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
  return uniqueIds(evidence.exports).filter(e => scoped(e, scope) && nonempty(e.operationId) && e.resourceId === row.id &&
    e.address === row.node.address && e.kind === row.node.kind && hex.test(e.contentDigest) &&
    Number.isSafeInteger(e.byteSize) && e.byteSize >= 0 && validTime(e.verifiedAt))
    .sort((a, b) => Date.parse(b.verifiedAt) - Date.parse(a.verifiedAt) || a.id.localeCompare(b.id));
}

export function exportStatus(points: readonly VerifiedExport[], backupId: string | undefined) {
  const point = uniqueIds(points).find(e => e.id === backupId);
  // A missing row is not a pending upload, and the backend does not expose
  // subsequent retention or a current download confirmation here.
  return point ? { point, state: "verified" as const } : undefined;
}

export function readbackVerdict(point: VerifiedExport, restore: RestoreReceipt): "verified" | "mismatch" | undefined {
  if (!hex.test(restore.expectedContentDigest) || !hex.test(restore.observedContentDigest) ||
    restore.expectedContentDigest !== point.contentDigest || !validTime(point.verifiedAt) ||
    !validTime(restore.verifiedAt) || Date.parse(restore.verifiedAt) < Date.parse(point.verifiedAt)) return undefined;
  const equal = restore.expectedContentDigest === restore.observedContentDigest;
  return equal && restore.status === "verified" ? "verified"
    : !equal && restore.status === "mismatch" ? "mismatch" : undefined;
}

export function matchingCopyReceipts(evidence: PortabilityEvidence | undefined, scope: BackupScope, points: readonly VerifiedExport[]) {
  if (evidence?.environmentId !== scope.environmentId || !Array.isArray(evidence.restores)) return [];
  const scopedPoints = new Map(uniqueIds(points).filter(p => scoped(p, scope)).map(p => [p.id, p] as const));
  return uniqueIds(evidence.restores).flatMap(record => {
    const point = scopedPoints.get(record.exportId);
    if (!point || !scoped(record, scope) || point.kind !== record.kind ||
      !nonempty(record.operationId) || !nonempty(record.targetAddress) || !nonempty(record.targetResourceId) ||
      record.operationId === point.operationId ||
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
  if (!manifest.resources.some(r => r.id === source.id && r.kind === source.kind) ||
    !manifest.resources.some(r => r.id === target.id && r.kind === target.kind && r.ownership === "managed")) return undefined;
  const app = manifest.services.find(s => s.id === serviceId);
  if (!app) return undefined;
  const before = manifest.bindings.filter(b => b.from === app.id && b.to === source.id && b.capability === "sql");
  if (before.length !== 1 || manifest.bindings.some(b => b.from === app.id && b.to === target.id)) return undefined;
  const fromKeys = bindingEnv(manifest, before[0]).map(f => f.key);
  const proposedKeys = bindingEnv(manifest, { ...before[0], to: target.id }).map(f => f.key);
  if (!fromKeys.length || !proposedKeys.length) return undefined;
  const usedByAnotherBinding = manifest.bindings.filter(b => b.from === app.id && b.id !== before[0].id)
    .flatMap(b => bindingEnv(manifest, b).map(field => field.key));
  const occupiedKeys = new Set([...(app.env ?? []).map(v => v.key), ...usedByAnotherBinding]);
  const keyConflicts = proposedKeys.filter(key => occupiedKeys.has(key));
  const otherConsumers = new Set(manifest.bindings.filter(b => b.to === source.id && b.from !== app.id).map(b => b.from)).size;
  return {
    service: app.name,
    current: source.name,
    proposed: target.name,
    fromKeys,
    proposedKeys,
    keysChange: fromKeys.length !== proposedKeys.length || fromKeys.some((key, i) => key !== proposedKeys[i]),
    keyConflicts,
    otherConsumers,
    production: environment.class === "production",
    environment: environment.name,
    blocked: "No approved cutover is recorded. Before a switch, review app compatibility, stable connection keys, how writes after the export will be reconciled, and a separate reviewed deployment.",
  };
}
