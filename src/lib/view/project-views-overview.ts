/**
 * 07 Overview — pure selectors: the services table rows (mark, role, address,
 * instances, estimated monthly cost), the header's alert wording and domain,
 * and the tile labels for the primary service.
 *
 * Reads the deployed revision's manifest (what runs, not the working copy),
 * the environment's newest deployment outputs (only when that deployment put
 * the running revision there), and the deployed cost breakdown the project
 * payload's changeset carries (`deployedCostBreakdown`).
 */
import type { Deployment, Output } from "@/lib/domain/types";
import type { RunningCostBreakdown } from "@/components/cost/running-cost-model";
import type { ManifestGraph } from "./manifest-shape";
import type { ServiceMarkKind } from "./mark-kinds";
import { money } from "./cost";
import { nodeAddress, primaryHost, type HostView } from "./host";
import { overviewDisplayHost } from "./overview-record-scope";
import type { AddressState } from "./serving-address";
import { serviceKindOf } from "./service-kind";
import { subjectName, type RunningNode } from "./project-views-model";

/* --------------------------------- header --------------------------------- */

/** "1 active alert" · "3 active alerts" · "No active alerts". */
export function alertCountLabel(open: number): string {
  if (open <= 0) return "No active alerts";
  return `${open} active alert${open === 1 ? "" : "s"}`;
}

/**
 * The outputs that describe what runs now: the newest deployment's, but only
 * when it is the one that put the running revision live. A newer failed or
 * in-flight deployment reports nothing about the running system.
 */
export function runningOutputs(
  latest: Pick<Deployment, "revisionId" | "status" | "outputs"> | undefined,
  runningRevisionId: string | undefined
): Output[] | undefined {
  if (!latest || !runningRevisionId) return undefined;
  if (latest.revisionId !== runningRevisionId || latest.status !== "succeeded") return undefined;
  return latest.outputs;
}

/** The project's domain for the header: the first service (manifest order) that has a configured or reported address, not a live link. */
export function primaryDomain(manifest: ManifestGraph, outputs?: readonly Output[], rehearsal = false): HostView | null {
  for (const s of manifest.services) {
    const host = primaryHost(manifest, s.id, outputs, rehearsal);
    if (host) return host;
  }
  return null;
}

/** "$65/mo" for the phone header (the caller adds "est."). */
export function monthlyLabel(usd: number | undefined): string | null {
  if (usd === undefined || !Number.isFinite(usd)) return null;
  return money(usd, { perMonth: true });
}

/* ---------------------------------- tiles --------------------------------- */

export interface OverviewTileLabels {
  rps: { desktop: string; phone: string };
  latency_p95: { desktop: string; phone: string };
  cpu: { desktop: string; phone: string };
}

/** "API requests / s" on desktop, "API req/s" on phones. */
export function tileLabels(serviceName: string): OverviewTileLabels {
  const s = subjectName(serviceName);
  return {
    rps: { desktop: `${s} requests / s`, phone: `${s} req/s` },
    latency_p95: { desktop: `${s} response time · p95`, phone: `${s} latency` },
    cpu: { desktop: `${s} CPU`, phone: `${s} CPU` },
  };
}

/* ---------------------------------- table --------------------------------- */

export interface OverviewRow {
  id: string;
  name: string;
  nodeType: "service" | "resource";
  mark: ServiceMarkKind;
  /** "Website", "API service", "PostgreSQL database"… (phone sub-line) */
  role: string;
  /** host, source path or connection host (desktop sub-line); null when nothing real names one */
  address: { text: string; simulated: boolean; addressState?: AddressState } | null;
  /** desired replicas for services, 1 for resources Zenith provisions, null for linked ones */
  instances: number | null;
  /** Estimated monthly cost for this node; an unpriced row is unknown, not free. */
  costUsd: number | undefined;
  costLabel: string;
}

/**
 * One row per running node. Instances: a service's desired `replicas`; a
 * managed resource is provisioned as exactly one instance; a linked
 * (referenced / external) resource is not run by Zenith, so it has none to
 * count. Cost: use this node’s recorded estimate (including an explicit zero).
 * The compact breakdown omits zero-cost rows, so absence alone is not a price.
 */
export function overviewRows(
  manifest: ManifestGraph,
  nodes: readonly RunningNode[],
  opts: { outputs?: readonly Output[]; rehearsal?: boolean; breakdown?: Pick<RunningCostBreakdown, "rows"> & {cost?: Pick<RunningCostBreakdown["cost"], "deployedPerNodeMonthlyUsd">} } = {}
): OverviewRow[] {
  const costs = new Map(opts.breakdown?.rows.map((r) => [r.id, r.usd]));
  const deployedPrices = opts.breakdown?.cost?.deployedPerNodeMonthlyUsd;
  return nodes.map((n) => {
    const kind = serviceKindOf(manifest, n.id);
    const nodeAddr = nodeAddress(manifest, n.id, opts.outputs, opts.rehearsal);
    // Source folders are not hosts. For configured hosts and connection
    // receipts, show only a parseable hostname/port, never a database path or query.
    const host = nodeAddr && nodeAddr.kind !== "source" ? overviewDisplayHost(nodeAddr.text) : undefined;
    const address = nodeAddr?.kind === "source" ? nodeAddr : nodeAddr && host ? { ...nodeAddr, text: host } : null;
    const linked = n.ownership === "referenced" || n.ownership === "external";
    const instances = n.nodeType === "service" ? (n.replicas ?? 1) : linked ? null : 1;
    const estimate = deployedPrices && Object.hasOwn(deployedPrices, n.id) ? deployedPrices[n.id] : costs.get(n.id);
    const costUsd = typeof estimate === "number" && Number.isFinite(estimate) && estimate >= 0 ? Math.max(0, estimate) : undefined;
    return {
      id: n.id,
      name: n.name,
      nodeType: n.nodeType,
      mark: kind.mark,
      role: kind.label,
      address,
      instances,
      costUsd,
      costLabel: costUsd === undefined ? "—" : costUsd > 0 && costUsd < 0.01 ? "<$0.01" : money(costUsd),
    };
  });
}

/**
 * A sparkline's points: the series averaged into at most `buckets` equal
 * slices, so sample noise does not read as a trend at 140px. The last bucket
 * ends on the newest sample; a short series is returned as is.
 */
export function sparkPoints(values: readonly number[], buckets = 24): number[] {
  const vals = values.filter((v) => Number.isFinite(v));
  if (vals.length <= buckets) return vals;
  const out: number[] = [];
  for (let i = 0; i < buckets; i++) {
    const from = Math.floor((i * vals.length) / buckets);
    const to = Math.floor(((i + 1) * vals.length) / buckets);
    const slice = vals.slice(from, Math.max(to, from + 1));
    out.push(slice.reduce((n, v) => n + v, 0) / slice.length);
  }
  return out;
}
