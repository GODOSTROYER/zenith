/**
 * The estimated running cost of what an environment has DEPLOYED, per
 * resource, from the figures the project payload already carries
 * (`changeset.cost`, priced on the server for the environment's provider and
 * region). Pure and client-safe: no price catalog is imported here.
 *
 * The changeset prices the working copy per node. The deployed revision's
 * per-node figures are read from `cost.deployedPerNodeMonthlyUsd` when the
 * server sends them; otherwise they are recovered from the changeset: a node
 * with no change costs what it costs after apply, a changed node costs its
 * after-apply figure minus its delta, a removed node costs minus its delta.
 * The total is always the server's own figure for the deployed revision
 * (`cost.currentMonthlyUsd`).
 */
import type { AnyManifest, Changeset, ChangesetCost } from "@/lib/domain/types";
import { v1View } from "@/lib/resources/upgrade";

/** Optional deployed-side breakdown a server may add to `ChangesetCost`. */
export type ChangesetCostWithDeployed = ChangesetCost & {
  deployedPerNodeMonthlyUsd?: Record<string, number>;
  deployedSharedMonthlyUsd?: number;
};

export const SHARED_ITEM_ID = "shared-infrastructure";

export interface RunningCostRow {
  id: string;
  name: string;
  /** "service · web", "resource · postgres", "route" */
  kind: string;
  usd: number;
}

export interface RunningCostBreakdown {
  /** priced resources, most expensive first (zero-cost rows omitted) */
  rows: RunningCostRow[];
  /** resources in the revision with no list price of their own */
  freeCount: number;
  sharedUsd: number;
  /** the server's total for the deployed revision */
  totalUsd: number;
  /** rows + shared, for the rounding note when it differs from the total */
  sumUsd: number;
  cost: ChangesetCost;
  /** false when per-row figures were recovered from the changeset rather than sent */
  exact: boolean;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Per-resource running cost of `deployed` for the environment `changeset`
 * was priced for. `undefined` when the changeset carries no pricing.
 */
export function deployedCostBreakdown(changeset: Changeset | undefined, deployed: AnyManifest): RunningCostBreakdown | undefined {
  const cost = changeset?.cost as ChangesetCostWithDeployed | undefined;
  if (!changeset || !cost) return undefined;
  const m = v1View(deployed);
  const nodes = [
    ...m.services.map((s) => ({ id: s.id, name: s.name, kind: `service · ${s.kind}` })),
    ...m.resources.map((r) => ({ id: r.id, name: r.name, kind: `resource · ${r.kind}` })),
    ...m.routes.map((r) => ({ id: r.id, name: r.host || r.id, kind: "route" })),
  ];

  const sent = cost.deployedPerNodeMonthlyUsd;
  const delta = new Map<string, { op: string; usd: number }>();
  for (const i of changeset.items) delta.set(i.nodeId, { op: i.op, usd: i.costDeltaUsd });

  const usdOf = (id: string): number => {
    if (sent) return sent[id] ?? 0;
    const change = delta.get(id);
    if (change?.op === "delete") return -change.usd;
    const after = cost.perNodeMonthlyUsd[id] ?? 0;
    return change ? after - change.usd : after;
  };

  const all = nodes.map((n) => ({ ...n, usd: round2(Math.max(0, usdOf(n.id))) }));
  const rows = all.filter((r) => r.usd >= 0.005).sort((a, b) => b.usd - a.usd);
  const sharedDelta = delta.get(SHARED_ITEM_ID)?.usd ?? 0;
  const sharedUsd = round2(Math.max(0, cost.deployedSharedMonthlyUsd ?? cost.sharedMonthlyUsd - sharedDelta));
  const sumUsd = round2(rows.reduce((n, r) => n + r.usd, 0) + sharedUsd);
  return {
    rows,
    freeCount: all.length - rows.length,
    sharedUsd,
    totalUsd: cost.currentMonthlyUsd,
    sumUsd,
    cost,
    exact: !!sent || changeset.items.length === 0,
  };
}

/** Per-resource now → after rows for the deploy review, shared networking included. */
export interface CostChangeRow {
  id: string;
  name: string;
  op: "create" | "update" | "delete";
  beforeUsd: number;
  afterUsd: number;
  deltaUsd: number;
}

export function costChangeRows(changeset: Changeset): CostChangeRow[] {
  const cost = changeset.cost;
  return changeset.items
    .filter((i) => Math.abs(i.costDeltaUsd) >= 0.005 || !Number.isFinite(i.costDeltaUsd))
    .map((i) => {
      const after = i.op === "delete" ? 0
        : i.nodeId === SHARED_ITEM_ID ? (cost?.sharedMonthlyUsd ?? i.costDeltaUsd)
        : (cost?.perNodeMonthlyUsd[i.nodeId] ?? (i.op === "create" ? i.costDeltaUsd : Number.NaN));
      const before = i.op === "create" ? 0 : i.op === "delete" ? -i.costDeltaUsd : after - i.costDeltaUsd;
      return { id: `${i.op}-${i.nodeId}`, name: i.nodeName, op: i.op, beforeUsd: round2(before), afterUsd: round2(after), deltaUsd: i.costDeltaUsd };
    });
}

/**
 * Changes a person made, for "N pending changes": the shared-networking line
 * is a cost consequence of those changes, not a change of its own.
 */
export function pendingChangeCount(changeset: Pick<Changeset, "items"> | undefined): number {
  return changeset?.items.filter((i) => i.nodeId !== SHARED_ITEM_ID).length ?? 0;
}
