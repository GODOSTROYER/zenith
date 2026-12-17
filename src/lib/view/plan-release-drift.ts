/**
 * 47 Infrastructure drift — the drift response as the design shows it.
 *
 * Pure (no React, no `node:`). Reads `DriftResponse` from
 * `GET /api/environments/[id]/drift` (`src/lib/drift`): `items[{kind, nodeId,
 * nodeName, nodeKind, severity, detail, fields[{field, expected, observed}]}]`,
 * `simulated`, `observedAt`, `provider`, `revision`. Nothing here invents a
 * difference, cost or value: the comparison uses only what the provider reported
 * against the deployed revision, and does not claim an available repair.
 */
import { reviewDriftItem } from "./plan-release-redaction";
import type { DriftField, DriftItem, DriftResponse } from "@/lib/drift";
import type { WorkspaceRole } from "@/lib/domain/roles";
import { roleShortfall } from "@/lib/domain/roles";
import { money } from "./cost";
import type { ServiceMarkKind } from "./mark-kinds";

/* --------------------------------- labels -------------------------------- */

const KIND_NOUN: Record<string, string> = {
  web: "Web service",
  worker: "Background jobs",
  cron: "Scheduled job",
  static: "Static site",
  postgres: "Database",
  redis: "Cache",
  object_store: "Object storage",
  queue: "Queue",
  email: "Email",
};

/** `postgres` → "Database"; an unknown kind reads "Resource" rather than the raw word. */
export function driftNodeKindLabel(kind: string): string {
  return KIND_NOUN[kind] ?? "Resource";
}

const KIND_MARK: Record<string, ServiceMarkKind> = {
  web: "web",
  worker: "worker",
  cron: "cron",
  static: "static",
  postgres: "postgres",
  redis: "redis",
  object_store: "object-storage",
  queue: "queue",
  email: "email",
};

/** The mark for a drift item's `nodeKind`. */
export function driftNodeMark(kind: string): ServiceMarkKind {
  return KIND_MARK[kind] ?? "unknown";
}

/** The status pill: what the difference is, in the design's words. */
export const DRIFT_STATUS: Record<DriftItem["kind"], { label: string; tone: "warn" | "err" | "info" }> = {
  changed: { label: "Changed", tone: "warn" },
  missing: { label: "Missing", tone: "err" },
  extra: { label: "Not in Zenith", tone: "info" },
};

/**
 * A field key as people read it: `size` → "Size", `replicas` → "Instances",
 * `env:LOG_LEVEL` → "LOG_LEVEL", `config:version` → "version setting".
 */
export function driftFieldLabel(field: string): string {
  if (field === "size") return "Size";
  if (field === "replicas") return "Instances";
  if (field.startsWith("env:")) return field.slice(4);
  if (field.startsWith("config:")) return `${field.slice(7)} setting`;
  return field;
}

/* --------------------------------- items --------------------------------- */

export interface DriftItemView {
  key: string;
  item: DriftItem;
  title: string;
  kindLabel: string;
  status: (typeof DRIFT_STATUS)[DriftItem["kind"]];
  /** one row group per field: Saved in Zenith (expected) / Running now (observed) */
  fields: (DriftField & { label: string })[];
  /** "Keep live value" / "Restore setting" apply — a changed node with fields */
  resolvable: boolean;
}

export function driftItemViews(items: readonly DriftItem[]): DriftItemView[] {
  return items.map(reviewDriftItem).map((item, i) => ({
    key: `${item.kind}-${item.nodeId || item.externalRef || item.nodeName}-${i}`,
    item,
    title: item.nodeName,
    kindLabel: driftNodeKindLabel(item.nodeKind),
    status: DRIFT_STATUS[item.kind],
    fields: (item.fields ?? []).map((f) => ({ ...f, label: driftFieldLabel(f.field) })),
    resolvable: item.kind === "changed" && !!item.nodeId && (item.fields?.length ?? 0) > 0,
  }));
}

/** Total field-level differences ("1 difference"); a missing or unmanaged node counts once. */
export function driftDifferenceCount(items: readonly DriftItem[]): number {
  return items.reduce((n, item) => n + Math.max(1, item.fields?.length ?? 0), 0);
}

export const differencesText = (n: number) => (n === 0 ? "No differences" : `${n} difference${n === 1 ? "" : "s"}`);

/** "Zenith Sandbox / local-1" — provider display name and the environment's region id. */
export function driftHostingText(drift: Pick<DriftResponse, "provider">, regionLabel?: string): string {
  return regionLabel ? `${drift.provider.displayName} / ${regionLabel}` : drift.provider.displayName;
}

/* ------------------------------ fetch states ----------------------------- */

export type DriftState =
  | { kind: "not-deployed" }
  | { kind: "loading" }
  | { kind: "unsupported"; message: string; fix?: string }
  | { kind: "error"; message: string; fix?: string }
  | { kind: "clear"; drift: DriftResponse }
  | { kind: "drift"; drift: DriftResponse };

/**
 * One state for the screen from the environment and the fetch. The route
 * refuses a never-deployed environment with 409 and a provider that cannot read
 * back with 501; both are explanations, not failures to retry.
 */
export function driftState(input: {
  deployed: boolean;
  data: DriftResponse | undefined;
  error: { status: number; message: string; fix?: string } | undefined;
}): DriftState {
  if (!input.deployed) return { kind: "not-deployed" };
  if (input.error) {
    if (input.error.status === 409 && /never been deployed/i.test(input.error.message)) return { kind: "not-deployed" };
    if (input.error.status === 501) return { kind: "unsupported", message: input.error.message, fix: input.error.fix };
    return { kind: "error", message: input.error.message, fix: input.error.fix };
  }
  if (!input.data) return { kind: "loading" };
  return input.data.items.length ? { kind: "drift", drift: input.data } : { kind: "clear", drift: input.data };
}

/* ------------------------------ restore page ----------------------------- */

export interface RestoreTarget {
  item: DriftItem;
  /** the fields being restored — one when `?field=` names it, all of the node's otherwise */
  fields: DriftField[];
}

/**
 * The drift item and field(s) the restore page is about, or `null` when the
 * node or field is not (or no longer) drifted.
 */
export function findRestoreTarget(
  drift: Pick<DriftResponse, "items">,
  nodeId: string | null | undefined,
  field: string | null | undefined
): RestoreTarget | null {
  if (!nodeId) return null;
  const raw = drift.items.find((i) => i.kind === "changed" && i.nodeId === nodeId);
  const item = raw ? reviewDriftItem(raw) : undefined;
  if (!item?.fields?.length) return null;
  if (!field) return { item, fields: item.fields };
  const f = item.fields.find((x) => x.field === field);
  return f ? { item, fields: [f] } : null;
}

/** The sentence under the restore title, built from the real values (never the stub's example copy). */
export function restoreSentence(target: RestoreTarget): string {
  if (target.fields.length === 1) {
    const f = target.fields[0];
    return `Return ${target.item.nodeName} ${driftFieldLabel(f.field)} from ${f.observed} to ${f.expected}, the value saved in Zenith.`;
  }
  return `Return ${target.fields.length} settings of ${target.item.nodeName} to the values saved in Zenith.`;
}

/** `/plan/drift/restore` query for one item: `node` + `field` when it has exactly one field. */
export function restoreParams(item: DriftItem): { node: string; field?: string } {
  return item.fields?.length === 1 ? { node: item.nodeId, field: item.fields[0].field } : { node: item.nodeId };
}

/* ---------------------------------- roles -------------------------------- */

/**
 * Why the resolve buttons are off for this caller, or `undefined`. Keeping the
 * live value is a draft edit (`system.setEnvVar` / `system.updateResource`);
 * restoring changes the running environment (`deploy.apply`).
 */
export function driftActionShortfall(
  action: "keep" | "restore",
  role: WorkspaceRole | null | undefined,
  required: WorkspaceRole
): string | undefined {
  return roleShortfall(required, role, action === "keep" ? "Keeping the live value" : "Restoring a setting");
}

/** Cost delta of a restore as the design words it: "No change" or "+$6/mo". */
export function restoreCostText(costDeltaUsd: number): string {
  return Math.abs(costDeltaUsd) < 0.005 ? "No change" : money(costDeltaUsd, { sign: true, perMonth: true });
}
