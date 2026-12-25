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

/**
 * The project's domain for the header: the first service (manifest order) that has a public address. An address whose
 * own check did not prove it (a `text` output) is not offered as the domain; the services table still lists it.
 */
export function primaryDomain(manifest: ManifestGraph, outputs?: readonly Output[]): HostView | null {
  for (const s of manifest.services) {
    const host = primaryHost(manifest, s.id, outputs);
    const unproven = host && !host.url && outputs?.some((o) => o.kind === "text" && o.value.replace(/\/$/, "").toLowerCase() === `https://${host.host}`.toLowerCase());
    if (host && !unproven) return host;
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
  address: { text: string; simulated: boolean } | null;
  /** desired replicas for services, 1 for resources Zenith provisions, null for linked ones */
  instances: number | null;
  /** estimated monthly cost; undefined when the environment has no pricing */
  costUsd: number | undefined;
  costLabel: string;
}

/**
 * One row per running node. Instances: a service's desired `replicas`; a
 * managed resource is provisioned as exactly one instance; a linked
 * (referenced / external) resource is not run by Zenith, so it has none to
 * count. Cost: the node's figure in the deployed breakdown; a node missing
 * from a present breakdown has no list price of its own ("$0").
 */
export function overviewRows(
  manifest: ManifestGraph,
  nodes: readonly RunningNode[],
  opts: { outputs?: readonly Output[]; breakdown?: Pick<RunningCostBreakdown, "rows"> } = {}
): OverviewRow[] {
  const costs = new Map(opts.breakdown?.rows.map((r) => [r.id, r.usd]));
  return nodes.map((n) => {
    const kind = serviceKindOf(manifest, n.id);
    const address = nodeAddress(manifest, n.id, opts.outputs);
    const linked = n.ownership === "referenced" || n.ownership === "external";
    const instances = n.nodeType === "service" ? (n.replicas ?? 1) : linked ? null : 1;
    const costUsd = opts.breakdown ? (costs.get(n.id) ?? 0) : undefined;
    return {
      id: n.id,
      name: n.name,
      nodeType: n.nodeType,
      mark: kind.mark,
      role: kind.label,
      address: address ? { text: address.text, simulated: address.simulated } : null,
      instances,
      costUsd,
      costLabel: costUsd === undefined ? "—" : money(costUsd),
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
