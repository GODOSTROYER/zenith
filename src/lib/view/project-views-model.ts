/**
 * S5 project views (07 Overview, 09 Logs, 10 Metrics, 27 Alerts and health) —
 * pure selectors shared by the four screens. No React, no store.
 *
 * Reads the manifest the environment is running (the deployed revision) and
 * turns it into the rows and subjects the design shows; formats the runtime
 * figures the metrics stubs return.
 */
import type { Ownership, ResourceKind, ServiceKind, ServiceSize } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";
import { serviceKind } from "./service-kind";
import type { ServiceStatusView } from "./service-status";

export type MetricKeyLike = "rps" | "latency_p95" | "cpu" | "memory" | "errors";

/** One service or resource of the running system, in table order (services first, then resources). */
export interface RunningNode {
  id: string;
  name: string;
  nodeType: "service" | "resource";
  kind: ServiceKind | ResourceKind;
  ownership: Ownership;
  /** desired replicas (services only) */
  replicas?: number;
  size?: ServiceSize;
}

/** Services, then resources, in manifest order — the order of every S5 table. */
export function runningNodes(manifest: ManifestGraph | null | undefined): RunningNode[] {
  if (!manifest) return [];
  return [
    ...manifest.services.map(
      (s): RunningNode => ({
        id: s.id,
        name: s.name,
        nodeType: "service",
        kind: s.kind,
        ownership: s.ownership,
        replicas: s.replicas,
        size: s.size,
      })
    ),
    ...manifest.resources.map(
      (r): RunningNode => ({ id: r.id, name: r.name, nodeType: "resource", kind: r.kind, ownership: r.ownership })
    ),
  ];
}

/**
 * The service the summary tiles talk about ("API requests / s"): the first
 * service whose kind reads "API service", else the first web service, else the
 * first service. `undefined` when nothing runs.
 */
export function primaryServiceId(manifest: ManifestGraph | null | undefined): string | undefined {
  if (!manifest || manifest.services.length === 0) return undefined;
  const api = manifest.services.find((s) => serviceKind(s, manifest).label === "API service");
  if (api) return api.id;
  return (manifest.services.find((s) => s.kind === "web") ?? manifest.services[0])?.id;
}

const ACRONYMS = new Set(["api", "cdn", "db", "sql", "ui", "gql", "grpc"]);

/** How a service name reads as the subject of a tile: "api" → "API", "web" → "Web", "checkout" → "Checkout". */
export function subjectName(name: string): string {
  if (ACRONYMS.has(name.toLowerCase())) return name.toUpperCase();
  return name.charAt(0).toUpperCase() + name.slice(1);
}

const grouped = (n: number, dp = 0) =>
  n.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp });

/** "1,800" · "1.8 s" / "96 ms" · "94%" · "430 MiB" / "1.2 GiB" · "1.2%". */
export function formatMetric(metric: MetricKeyLike, value: number): string {
  switch (metric) {
    case "rps":
      return grouped(value, value < 10 && value % 1 !== 0 ? 1 : 0);
    case "latency_p95":
      return value >= 1000 ? `${grouped(value / 1000, value % 1000 === 0 ? 0 : 1)} s` : `${grouped(value)} ms`;
    case "cpu":
      return `${grouped(value)}%`;
    case "memory":
      return value >= 1024 ? `${grouped(value / 1024, 1)} GiB` : `${grouped(value)} MiB`;
    case "errors":
      return `${grouped(value, value % 1 === 0 ? 0 : 1)}%`;
  }
}

/** Short metric names as the design writes them. */
export const METRIC_LABEL: Record<MetricKeyLike, string> = {
  rps: "Requests / s",
  latency_p95: "Response time · p95",
  cpu: "CPU",
  memory: "Memory",
  errors: "Errors",
};

/** Only observations count toward a health summary, not linked or merely provisioned nodes. */
export function healthySummary(statuses: readonly Pick<ServiceStatusView, "state" | "healthChecked">[]): { healthy: number; total: number } {
  const counted = statuses.filter((s) => s.healthChecked !== false && s.state !== "linked" && s.state !== "planned" && s.state !== "not_deployed");
  return {
    healthy: counted.filter((s) => s.state === "online").length,
    total: counted.length,
  };
}

/** `HH:MM` in UTC — the design's clock ("09:57 UTC"). */
export function utcClock(iso: string, seconds = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(11, seconds ? 19 : 16);
}
