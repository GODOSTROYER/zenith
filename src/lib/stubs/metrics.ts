/**
 * Metrics stubs — slice S5 (07 Overview, 10 Metrics, 27 Alerts and health),
 * also S6 (11/19/20 CPU and memory tiles), S9 (28 Incident chart) and the
 * canvas alert strip (05 "1.8 s").
 *
 * Product A measures nothing: `/api/health/:envId` is the log simulator
 * (`simulated: true`, one `latencyMs`, replicas). There is no requests/s, p95,
 * CPU, memory or time series on any Product A route. The platform's
 * observability fabric (`src/lib/observability`, CloudWatch / Prometheus
 * `MetricSeries`) is the real source to wire.
 *
 * Every figure here must render with the example-data chip; never present it
 * as measured.
 */
import { readStub } from "./define";
import { EXAMPLE_NOW, round, seeded, shiftMinutes } from "./example";
import { exampleRuntime, isDesignHotspot, type NodeRef, type RuntimeProvenance, type SeriesPoint } from "./shared";

export type MetricKey = "rps" | "latency_p95" | "cpu" | "memory" | "errors";
export type MetricRange = "15m" | "1h" | "24h";
export type MetricUnit = "req/s" | "ms" | "%" | "MiB";

export const METRIC_UNIT: Record<MetricKey, MetricUnit> = {
  rps: "req/s",
  latency_p95: "ms",
  cpu: "%",
  memory: "MiB",
  errors: "%",
};

export interface MetricsSnapshot extends RuntimeProvenance {
  serviceId: string;
  /** requests per second ("1,800") */
  rps: number;
  /** 95th percentile response time ("1.8 s" = 1800) */
  p95Ms: number;
  /** CPU utilisation across replicas ("94%") */
  cpuPct: number;
  /** memory in use per replica ("430 MiB") */
  memoryMiB: number;
  /** the size's memory limit (`SIZE_SPECS`), for "512 / 512 MiB" */
  memoryLimitMiB: number;
  /** failed requests ("1.2%") */
  errorRatePct: number;
  /** "Production · 09:57 UTC" */
  measuredAt: string;
}

export interface MetricSeries extends RuntimeProvenance {
  serviceId: string;
  metric: MetricKey;
  range: MetricRange;
  unit: MetricUnit;
  points: SeriesPoint[];
  /** the alert threshold drawn as a dashed line ("1 s limit"), when a rule exists for this metric */
  limit?: number;
}

export interface MetricBaseline {
  serviceId: string;
  metric: MetricKey;
  unit: MetricUnit;
  /** "The usual time is 96 ms." */
  usual: number;
  /** the window the usual value is computed over */
  window: "7d";
}

const PROVENANCE: RuntimeProvenance = { simulated: true, source: "example" };

const valueOf = (metric: MetricKey, r: ReturnType<typeof exampleRuntime>): number =>
  ({ rps: r.rps, latency_p95: r.p95Ms, cpu: r.cpuPct, memory: r.memoryMiB, errors: r.errorRatePct })[metric];

const usualOf = (metric: MetricKey, r: ReturnType<typeof exampleRuntime>): number =>
  ({
    rps: round(r.rps * 0.8),
    latency_p95: r.usualP95Ms,
    cpu: round(r.cpuPct * 0.45),
    memory: round(r.memoryMiB * 0.8),
    errors: round(r.errorRatePct * 0.2, 1),
  })[metric];

const SPAN: Record<MetricRange, { minutes: number; points: number }> = {
  "15m": { minutes: 15, points: 31 },
  "1h": { minutes: 60, points: 61 },
  "24h": { minutes: 1440, points: 97 },
};

const LIMIT: Partial<Record<MetricKey, number>> = { latency_p95: 1000, cpu: 85, errors: 2 };

const snapshot = (environmentId: string, node: Pick<NodeRef, "id" | "name">, now: string): MetricsSnapshot => {
  const r = exampleRuntime(environmentId, node);
  return {
    serviceId: node.id,
    rps: r.rps,
    p95Ms: r.p95Ms,
    cpuPct: r.cpuPct,
    memoryMiB: r.memoryMiB,
    memoryLimitMiB: r.memoryLimitMiB,
    errorRatePct: r.errorRatePct,
    measuredAt: now,
    ...PROVENANCE,
  };
};

const current = readStub(
  {
    id: "metrics.current",
    kind: "read",
    summary:
      "Latest runtime figures for one service in an environment: requests/s, p95 response time, CPU %, memory used and its limit, error rate, when measured, and provenance (simulated / source). Real source: the observability fabric keyed by Product A environment and service ids; providers without a source return \"no metrics source\", never invented numbers. Alias: metrics.serviceUsage (11, 19, 20).",
    screens: ["05", "07", "10", "11", "19", "20", "27", "28"],
    replaceWith: "src/lib/observability (MetricQuery / MetricSeries; sources/aws-cloudwatch-metrics.ts, sources/prometheus.ts)",
    label: "Metrics aren't connected to a source yet",
  },
  (environmentId: string, serviceId: string, hints: { name?: string; now?: string } = {}): MetricsSnapshot =>
    snapshot(environmentId, { id: serviceId, name: hints.name ?? serviceId }, hints.now ?? EXAMPLE_NOW)
);

const currentAll = readStub(
  {
    id: "metrics.currentAll",
    kind: "read",
    summary:
      "metrics.current for every service and resource of an environment in one read (node id → snapshot), for the service health table's CPU and memory columns.",
    screens: ["27", "07"],
    replaceWith: "src/lib/observability (one query per environment)",
    label: "Metrics aren't connected to a source yet",
  },
  (environmentId: string, hints: { nodes: NodeRef[]; now?: string }): Record<string, MetricsSnapshot> =>
    Object.fromEntries(hints.nodes.map((n) => [n.id, snapshot(environmentId, n, hints.now ?? EXAMPLE_NOW)]))
);

const series = readStub(
  {
    id: "metrics.series",
    kind: "read",
    summary:
      "A time series for one service metric (requests/s, p95 latency, CPU, memory, errors) over 15 minutes, 1 hour or 24 hours: evenly spaced points, unit, the alert threshold for that metric when one exists, and provenance. Revision markers come from the deployments list, not from here. One stub for the sparklines (07), the metrics chart (10) and the incident charts (27, 28).",
    screens: ["07", "10", "27", "28"],
    replaceWith: "src/lib/observability MetricSeries (sources/aws-cloudwatch-metrics.ts, sources/prometheus.ts)",
    label: "Metrics aren't connected to a source yet",
  },
  (
    environmentId: string,
    serviceId: string,
    metric: MetricKey,
    range: MetricRange,
    hints: { name?: string; now?: string } = {}
  ): MetricSeries => {
    const node = { id: serviceId, name: hints.name ?? serviceId };
    const runtime = exampleRuntime(environmentId, node);
    const now = hints.now ?? EXAMPLE_NOW;
    const { minutes, points } = SPAN[range];
    const step = minutes / (points - 1);
    const end = valueOf(metric, runtime);
    const usual = usualOf(metric, runtime);
    // The hot spot breaches six minutes before `now` (09:51 on the design's 09:57 clock).
    const breachAt = isDesignHotspot(node) ? Math.min(6, minutes / 3) : -1;
    const r = seeded("metrics.series", environmentId, serviceId, metric, range);
    const dp = metric === "errors" ? 1 : 0;
    const out: SeriesPoint[] = [];
    for (let i = 0; i < points; i++) {
      const before = minutes - i * step;
      const ramp = breachAt > 0 && before <= breachAt ? 1 - before / breachAt : 0;
      const base = breachAt > 0 ? usual + (end - usual) * Math.min(1, ramp * 1.4) : end;
      const v = i === points - 1 ? end : Math.max(0, round(base * (1 + (r.next() - 0.5) * 0.12), dp));
      out.push({ t: shiftMinutes(now, -before), v });
    }
    const limit = LIMIT[metric];
    return {
      serviceId,
      metric,
      range,
      unit: METRIC_UNIT[metric],
      points: out,
      ...(limit !== undefined ? { limit } : {}),
      ...PROVENANCE,
    };
  }
);

const baseline = readStub(
  {
    id: "metrics.baseline",
    kind: "read",
    summary:
      "The usual value of one service metric (median over the last 7 days) so an incident can say \"The usual time is 96 ms.\"",
    screens: ["27", "28"],
    replaceWith: "src/lib/observability (MetricQuery with a 7-day window)",
    label: "Metrics aren't connected to a source yet",
  },
  (environmentId: string, serviceId: string, metric: MetricKey, hints: { name?: string } = {}): MetricBaseline => ({
    serviceId,
    metric,
    unit: METRIC_UNIT[metric],
    usual: usualOf(metric, exampleRuntime(environmentId, { id: serviceId, name: hints.name ?? serviceId })),
    window: "7d",
  })
);

export const metrics = { current, currentAll, series, baseline } as const;
