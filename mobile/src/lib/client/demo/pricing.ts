/**
 * Cost model — the web product's static estimate tables (`src/lib/cost/pricing.ts`),
 * value for value. It prices a manifest, never an account; every number it
 * produces is an estimate and is labelled so wherever it is shown.
 */
import type { CostLine, Manifest, ServiceSize } from "@/lib/types";

/** USD / month for one replica of a service, by size. */
const SERVICE_MONTHLY: Record<ServiceSize, number> = { nano: 3.5, small: 7, standard: 14, performance: 42 };

/** USD / month for resources, by kind and size. */
const RESOURCE_MONTHLY: Record<string, Record<ServiceSize, number>> = {
  postgres: { nano: 6, small: 12, standard: 26, performance: 78 },
  redis: { nano: 4, small: 8, standard: 18, performance: 50 },
  object_store: { nano: 1, small: 2.5, standard: 6, performance: 15 },
  queue: { nano: 1, small: 2, standard: 5, performance: 12 },
  email: { nano: 1, small: 3, standard: 8, performance: 20 },
};

/** Routes with managed TLS. */
const ROUTE_MONTHLY = 0.5;

/** Per-size vCPU / memory, shown so defaults are never hidden. */
export const SIZE_SPECS: Record<ServiceSize, { vcpu: number; memoryMb: number }> = {
  nano: { vcpu: 0.25, memoryMb: 256 },
  small: { vcpu: 0.5, memoryMb: 512 },
  standard: { vcpu: 1, memoryMb: 1024 },
  performance: { vcpu: 2, memoryMb: 4096 },
};

export const round2 = (n: number): number => Math.round(n * 100) / 100;

export function nodeMonthlyCostUsd(m: Manifest, nodeId: string): number {
  const s = m.services.find((x) => x.id === nodeId);
  if (s) {
    if (s.kind === "cron") return SERVICE_MONTHLY[s.size] * 0.15; // runs briefly
    if (s.kind === "static") return 1.5;
    // Zero replicas runs nothing and bills nothing; the estimate must say so.
    return SERVICE_MONTHLY[s.size] * Math.max(0, s.replicas);
  }
  const r = m.resources.find((x) => x.id === nodeId);
  if (r) {
    if (r.ownership !== "managed") return 0; // referenced/external: not our bill
    return RESOURCE_MONTHLY[r.kind]?.[r.size] ?? 0;
  }
  if (m.routes.some((x) => x.id === nodeId)) return ROUTE_MONTHLY;
  return 0;
}

export function monthlyCostUsd(m: Manifest): number {
  let total = 0;
  for (const s of m.services) total += nodeMonthlyCostUsd(m, s.id);
  for (const r of m.resources) total += nodeMonthlyCostUsd(m, r.id);
  for (const rt of m.routes) total += nodeMonthlyCostUsd(m, rt.id);
  return round2(total);
}

/** One line per node, in the order the manifest lists them. */
export function costLines(m: Manifest): CostLine[] {
  const lines: CostLine[] = [];
  for (const s of m.services) {
    const detail =
      s.kind === "cron"
        ? `${s.size} · runs on ${s.schedule ?? "a schedule"}`
        : s.kind === "static"
          ? "static files"
          : `${s.size} × ${s.replicas} replica${s.replicas === 1 ? "" : "s"}`;
    lines.push({ nodeId: s.id, nodeName: s.name, nodeType: "service", kind: s.kind, detail, monthlyUsd: round2(nodeMonthlyCostUsd(m, s.id)) });
  }
  for (const r of m.resources)
    lines.push({
      nodeId: r.id,
      nodeName: r.name,
      nodeType: "resource",
      kind: r.kind,
      detail: r.ownership === "managed" ? r.size : `${r.ownership} — not on this estimate`,
      monthlyUsd: round2(nodeMonthlyCostUsd(m, r.id)),
    });
  for (const rt of m.routes)
    lines.push({ nodeId: rt.id, nodeName: rt.host, nodeType: "route", kind: "route", detail: rt.tls ? "managed TLS" : "no TLS", monthlyUsd: ROUTE_MONTHLY });
  return lines;
}
