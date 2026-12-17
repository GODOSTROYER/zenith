/**
 * 48 Release draft — pure selectors over the real project payload.
 *
 * Reads only: `changesets[envId]` (items, cost), `project.workingManifest`,
 * `env.deployedRevisionId` + `revisions[]`, and `SIZE_SPECS`. The draft is
 * the working manifest, shared by every environment; each environment's
 * pending changes are the server's diff against what it runs.
 *
 * No React, no `node:`. Unit-tested in tests/redesign/plan-release/draft*.
 */
import { SIZE_SPECS } from "@/lib/cost/pricing";
import type { WorkspaceRole } from "@/lib/domain/roles";
import { roleShortfall } from "@/lib/domain/roles";
import type { ChangeOp, Changeset, Resource, Service, ServiceSize } from "@/lib/domain/types";
import { groupChangeItems, type ChangeGroup } from "./changes";
import { estimateDelta, money } from "./cost";
import type { ManifestGraph } from "./manifest-shape";
import type { ServiceMarkKind } from "./mark-kinds";
import { serviceKind, serviceKindOf } from "./service-kind";

/* --------------------------------- sizes --------------------------------- */

export const SIZE_TIERS: readonly ServiceSize[] = ["nano", "small", "standard", "performance"];

const TIER_LABEL: Record<ServiceSize, string> = {
  nano: "Nano",
  small: "Small",
  standard: "Standard",
  performance: "Performance",
};

export const sizeLabel = (size: ServiceSize): string => TIER_LABEL[size] ?? size;

/** "0.5 vCPU · 512 MB memory", "1 vCPU · 1 GB memory" — compute and memory, never storage. */
export function sizeSpec(size: ServiceSize): string {
  const spec = SIZE_SPECS[size];
  if (!spec) return "";
  const mem = spec.memoryMb >= 1024 ? `${spec.memoryMb / 1024} GB` : `${spec.memoryMb} MB`;
  return `${spec.vcpu} vCPU · ${mem} memory`;
}

/* --------------------------------- nodes --------------------------------- */

type DraftNode = { type: "service"; node: Service } | { type: "resource"; node: Resource };

export function findNode(m: ManifestGraph, nodeId: string): DraftNode | null {
  const s = m.services.find((x) => x.id === nodeId);
  if (s) return { type: "service", node: s };
  const r = m.resources.find((x) => x.id === nodeId);
  if (r) return { type: "resource", node: r };
  return null;
}

/**
 * Whether the size tier means anything for this node: a static site is priced
 * flat and an external/referenced resource is not Zenith's to size.
 */
export function sizeApplies(found: DraftNode): { applies: true } | { applies: false; reason: string } {
  if (found.type === "service" && found.node.kind === "static")
    return { applies: false, reason: "Static sites are served as files — they have no size to choose." };
  if (found.type === "resource" && found.node.ownership !== "managed")
    return { applies: false, reason: "Zenith connects to this resource but doesn't manage its size." };
  return { applies: true };
}

/** "Website · Node.js · Standard · 1 vCPU · 1 GB memory" — real fields only. */
export function nodeSubtitle(m: ManifestGraph, found: DraftNode): string {
  const kind = serviceKind(found.node, m);
  const parts = [kind.technology && kind.technology !== kind.label ? `${kind.label} · ${kind.technology}` : kind.label];
  if (sizeApplies(found).applies) {
    parts.push(sizeLabel(found.node.size));
    if (found.type === "service" && found.node.replicas !== 1 && found.node.kind !== "cron")
      parts.push(found.node.replicas === 0 ? "stopped (0 instances)" : `${found.node.replicas} instances`);
  } else if (found.type === "resource") {
    parts.push(found.node.ownership === "external" ? "External" : "Connected, not managed");
  }
  return parts.join(" · ");
}

/* ------------------------------ pending rows ----------------------------- */

export type DraftRowKind = "node" | "connection" | "domain" | "shared";

export interface DraftRow {
  key: string;
  kind: DraftRowKind;
  nodeId: string;
  op: ChangeOp;
  /** "New" / "Changed" / "Removed" */
  opLabel: string;
  /** a node row shows the node name; other rows the grouped title ("Connect web to api") */
  title: string;
  subtitle: string;
  /** null for non-node rows: the screen draws an icon for the row kind */
  mark: ServiceMarkKind | null;
  /**
   * est. USD/month: the node's priced cost after the change; for a removal the
   * (negative) saving. null when nothing is priced (a connection).
   */
  monthlyUsd: number | null;
  /** true when the monthly figure is a signed change rather than a running cost */
  signed: boolean;
  /** node rows open the Edit service screen */
  editable: boolean;
}

export const OP_LABEL: Record<ChangeOp, string> = { create: "New", update: "Changed", delete: "Removed" };

function rowFor(g: ChangeGroup, working: ManifestGraph, cs: Pick<Changeset, "cost">): DraftRow {
  const base = { key: g.key, nodeId: g.nodeId, op: g.op, opLabel: OP_LABEL[g.op] };
  if (g.nodeType === "service" || g.nodeType === "resource") {
    const found = g.op === "delete" ? null : findNode(working, g.nodeId);
    const head = g.items[0];
    if (!found) {
      return {
        ...base,
        kind: "node",
        title: head.nodeName,
        subtitle: head.explanation,
        mark: "unknown",
        monthlyUsd: g.costDeltaUsd,
        signed: true,
        editable: true,
      };
    }
    const priced = cs.cost?.perNodeMonthlyUsd[g.nodeId];
    return {
      ...base,
      kind: "node",
      title: found.node.name,
      subtitle: nodeSubtitle(working, found),
      mark: serviceKindOf(working, g.nodeId).mark,
      monthlyUsd: priced ?? null,
      signed: false,
      editable: true,
    };
  }
  const priced = g.costDeltaUsd !== 0 ? g.costDeltaUsd : null;
  if (g.nodeType === "binding")
    return { ...base, kind: "connection", title: g.title, subtitle: g.subtitle, mark: null, monthlyUsd: priced, signed: true, editable: false };
  if (g.nodeType === "route")
    return { ...base, kind: "domain", title: g.title, subtitle: g.subtitle, mark: null, monthlyUsd: priced, signed: true, editable: false };
  return {
    ...base,
    kind: "shared",
    title: g.title,
    subtitle: g.subtitle,
    mark: null,
    monthlyUsd: g.costDeltaUsd,
    signed: g.op !== "create",
    editable: false,
  };
}

/**
 * One row per thing a person did (`groupChangeItems`): services and resources
 * lead their rows, a connection or domain created with its service folds into
 * that service's row, and only stand-alone connection / domain / project-wide
 * changes get their own (non-editable) row. Node rows come first.
 */
export function draftRows(
  changeset: Pick<Changeset, "items" | "cost">,
  working: ManifestGraph
): DraftRow[] {
  const rows = groupChangeItems(changeset, { working }).map((g) => rowFor(g, working, changeset));
  const rank: Record<DraftRowKind, number> = { node: 0, connection: 1, domain: 1, shared: 2 };
  return rows.map((r, i) => ({ r, i })).sort((a, b) => rank[a.r.kind] - rank[b.r.kind] || a.i - b.i).map(({ r }) => r);
}

/** "1 change" / "7 changes" — counts rows, as listed. */
export const changeCountLabel = (n: number): string => `${n} ${n === 1 ? "change" : "changes"}`;

/** Row money: "$74.58/mo est." / "−$12/mo est." / null. */
export function rowMoney(row: Pick<DraftRow, "monthlyUsd" | "signed">): string | null {
  if (row.monthlyUsd == null) return null;
  return `${money(row.monthlyUsd, { perMonth: true, sign: row.signed })} est.`;
}

/* ------------------------------- connections ------------------------------ */

export interface ConnectionEnd {
  id: string;
  name: string;
  mark: ServiceMarkKind;
}

export interface DraftConnection {
  id: string;
  from: ConnectionEnd;
  to: ConnectionEnd;
  /** `connected`: the running revision has this binding (not a live probe); `in_draft`: new in the draft */
  status: "connected" | "in_draft";
}

function endOf(m: ManifestGraph, id: string): ConnectionEnd {
  const route = m.routes.find((r) => r.id === id);
  if (route) return { id, name: route.host, mark: "web" };
  const found = findNode(m, id);
  return { id, name: found?.node.name ?? id, mark: serviceKindOf(m, id).mark };
}

/**
 * Every binding of the draft, From → To. "Connected" only when the
 * environment runs a revision and the binding is not created by this
 * changeset — i.e. the deployed revision has it. Otherwise "In draft".
 */
export function draftConnections(
  working: ManifestGraph,
  changeset: Pick<Changeset, "items"> | undefined,
  deployed: boolean
): DraftConnection[] {
  const created = new Set(
    (changeset?.items ?? []).filter((i) => i.nodeType === "binding" && i.op === "create").map((i) => i.nodeId)
  );
  return working.bindings.map((b) => ({
    id: b.id,
    from: endOf(working, b.from),
    to: endOf(working, b.to),
    status: deployed && !created.has(b.id) ? "connected" : "in_draft",
  }));
}

export const CONNECTION_STATUS_LABEL: Record<DraftConnection["status"], string> = {
  connected: "Connected",
  in_draft: "In draft",
};

/* -------------------------------- estimate -------------------------------- */

export interface DraftEstimate {
  live: string;
  change: string;
  after: string;
  changeTone: "increase" | "decrease" | "neutral";
  simulated: boolean;
  /** provenance sentence (`cost.label`), or the flat-table fallback */
  note: string;
}

export const FLAT_TABLE_NOTE = "Estimated from Zenith's flat price table, not priced for this environment.";

export function draftEstimate(changeset: Pick<Changeset, "projectedMonthlyUsd" | "totalCostDeltaUsd" | "cost">): DraftEstimate {
  const d = estimateDelta(changeset);
  return {
    live: money(d.currentUsd, { perMonth: true }),
    change: money(d.deltaUsd, { perMonth: true, sign: true }),
    after: money(d.afterUsd, { perMonth: true }),
    changeTone: d.deltaUsd > 0.004 ? "increase" : d.deltaUsd < -0.004 ? "decrease" : "neutral",
    simulated: d.simulated,
    note: d.basisLabel ?? FLAT_TABLE_NOTE,
  };
}

/** "Revision 3 is live" / "Not deployed yet" / "A revision is live" (metadata not loaded). */
export function liveRevisionLabel(
  env: { deployedRevisionId?: string } | undefined,
  revisions: readonly { id: string; number: number }[]
): { deployed: boolean; label: string } {
  if (!env?.deployedRevisionId) return { deployed: false, label: "Not deployed yet" };
  const rev = revisions.find((r) => r.id === env.deployedRevisionId);
  return { deployed: true, label: rev ? `Revision ${rev.number} is live` : "A revision is live" };
}

/* ------------------------------ edit service ------------------------------ */

/**
 * New in the draft = created relative to EVERY environment's changeset. The
 * working manifest is shared, so removing a node that one environment already
 * runs would also queue its deletion there — that is not "remove from draft".
 */
export function isNewInDraft(nodeId: string, changesets: Record<string, Pick<Changeset, "items">>): boolean {
  const all = Object.values(changesets);
  if (all.length === 0) return false;
  return all.every((cs) => cs.items.some((i) => i.nodeId === nodeId && i.op === "create"));
}

export type RemoveMode =
  /** exact: system.removeService / system.removeResource, plan-first */
  | { kind: "remove"; actionId: "system.removeService" | "system.removeResource"; input: Record<string, string> }
  /** a deployed node: undo via the `release.revertNode` write stub */
  | { kind: "revert" }
  /** nothing to undo for this environment */
  | { kind: "none" };

export function removeModeFor(
  nodeId: string,
  nodeType: "service" | "resource" | null,
  op: ChangeOp | null,
  changesets: Record<string, Pick<Changeset, "items">>
): RemoveMode {
  if (op === null) return { kind: "none" };
  if (op === "create" && nodeType && isNewInDraft(nodeId, changesets))
    return nodeType === "service"
      ? { kind: "remove", actionId: "system.removeService", input: { serviceId: nodeId } }
      : { kind: "remove", actionId: "system.removeResource", input: { resourceId: nodeId } };
  return { kind: "revert" };
}

/** The real action that stages a size change for this node. */
export function sizeUpdateAction(
  nodeType: "service" | "resource",
  nodeId: string,
  size: ServiceSize,
  projectId: string
): { actionId: "system.updateService" | "system.updateResource"; input: Record<string, string> } {
  return nodeType === "service"
    ? { actionId: "system.updateService", input: { projectId, serviceId: nodeId, size } }
    : { actionId: "system.updateResource", input: { projectId, resourceId: nodeId, size } };
}

/** The draft op for one node in one environment's changeset, or null when unchanged there. */
export function nodeOp(nodeId: string, changeset: Pick<Changeset, "items"> | undefined): ChangeOp | null {
  const item = changeset?.items.find((i) => i.nodeId === nodeId && (i.nodeType === "service" || i.nodeType === "resource"));
  return item?.op ?? null;
}

/**
 * The project's est. monthly cost after picking `selected` instead of
 * `current`: the changeset's projected total plus the difference between the
 * two option prices (one source for both, so an unchanged choice is unchanged).
 */
export function projectedAfterResize(
  projectedUsd: number,
  prices: readonly { size: ServiceSize; monthlyUsd: number }[] | undefined,
  current: ServiceSize,
  selected: ServiceSize
): number {
  if (!prices || selected === current) return projectedUsd;
  const a = prices.find((p) => p.size === current)?.monthlyUsd;
  const b = prices.find((p) => p.size === selected)?.monthlyUsd;
  if (a === undefined || b === undefined) return projectedUsd;
  return Math.round((projectedUsd + b - a) * 100) / 100;
}

/* ---------------------------------- roles --------------------------------- */

/** Editing the draft (system.* actions) needs editor. Undefined = allowed. */
export function draftEditShortfall(role: WorkspaceRole | null | undefined): string | undefined {
  if (!role) return undefined;
  return roleShortfall("editor", role, "Changing the draft");
}

/* ----------------------------------- URLs --------------------------------- */

/** state2 path segment, relative to the project: `draft/service/<id>`. */
export const draftServiceView = (nodeId: string) => `draft/service/${encodeURIComponent(nodeId)}`;
