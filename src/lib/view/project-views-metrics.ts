/**
 * 10 Metrics — pure selectors: URL state, revision markers from real
 * deployments, the caption under the chart, the tile list and the axis format.
 * No React, no store; unit-tested in tests/redesign/project-views/metrics.test.ts.
 */
import { formatMetric, METRIC_LABEL, utcClock } from "./project-views-model";

export type MetricsMetric = "rps" | "latency_p95" | "cpu" | "memory";
export type MetricsRange = "1h" | "24h";

export const METRICS_METRICS: readonly MetricsMetric[] = ["rps", "latency_p95", "cpu", "memory"];
export const METRICS_RANGES: readonly MetricsRange[] = ["1h", "24h"];
export const DEFAULT_METRIC: MetricsMetric = "latency_p95";
export const DEFAULT_RANGE: MetricsRange = "1h";

export const RANGE_MINUTES: Record<MetricsRange, number> = { "1h": 60, "24h": 1440 };
export const RANGE_LABEL: Record<MetricsRange, string> = { "1h": "1 hour", "24h": "24 hours" };
const RANGE_PHRASE: Record<MetricsRange, string> = { "1h": "the last hour", "24h": "the last 24 hours" };

export interface MetricsUrlState {
  /** a running service id, or undefined while nothing runs */
  service: string | undefined;
  range: MetricsRange;
  metric: MetricsMetric;
}

interface ParamsLike {
  get(name: string): string | null;
}

/**
 * Reads `?service=&range=&metric=`. Anything unknown falls back: the service to
 * `defaultService` (the primary one), the range to 1 hour, the metric to p95.
 */
export function parseMetricsState(
  params: ParamsLike,
  serviceIds: readonly string[],
  defaultService: string | undefined
): MetricsUrlState {
  const service = params.get("service");
  const range = params.get("range");
  const metric = params.get("metric");
  return {
    service:
      service && serviceIds.includes(service)
        ? service
        : defaultService && serviceIds.includes(defaultService)
          ? defaultService
          : serviceIds[0],
    range: (METRICS_RANGES as readonly string[]).includes(range ?? "") ? (range as MetricsRange) : DEFAULT_RANGE,
    metric: (METRICS_METRICS as readonly string[]).includes(metric ?? "") ? (metric as MetricsMetric) : DEFAULT_METRIC,
  };
}

/**
 * The query string for `state`, keeping every other parameter (`env` first as
 * it was). Defaults are left out so the plain URL stays plain.
 */
export function serializeMetricsState(
  state: MetricsUrlState,
  current: string | URLSearchParams,
  defaultService: string | undefined
): string {
  const out = new URLSearchParams(current);
  const put = (key: string, value: string | undefined, fallback: string | undefined) => {
    if (value === undefined || value === fallback) out.delete(key);
    else out.set(key, value);
  };
  put("service", state.service, defaultService);
  put("range", state.range, DEFAULT_RANGE);
  put("metric", state.metric, DEFAULT_METRIC);
  return out.toString();
}

/* -------------------------------- markers -------------------------------- */

export interface DeploymentLike {
  id: string;
  revisionId: string;
  status: string;
  changeSummary: string;
  endedAt?: string;
}

export interface RevisionLike {
  id: string;
  number: number;
  message: string;
}

export interface RevisionMarker {
  deploymentId: string;
  revisionId: string;
  /** undefined when the revision is not in the project's list */
  revisionNumber: number | undefined;
  /** "Revision 2" */
  label: string;
  endedAt: string;
  /** epoch ms, the chart's x */
  x: number;
  /** what changed: the revision's message, else the deployment's change summary */
  summary: string;
}

/**
 * Succeeded deployments whose `endedAt` falls inside the chart's window
 * (`now - range` … `now`), oldest first. Never invents one.
 */
export function revisionMarkers(
  deployments: readonly DeploymentLike[],
  revisions: readonly RevisionLike[],
  now: string,
  range: MetricsRange
): RevisionMarker[] {
  const end = Date.parse(now);
  if (!Number.isFinite(end)) return [];
  const start = end - RANGE_MINUTES[range] * 60_000;
  const out: RevisionMarker[] = [];
  for (const d of deployments) {
    if (d.status !== "succeeded" || !d.endedAt) continue;
    const x = Date.parse(d.endedAt);
    if (!Number.isFinite(x) || x < start || x > end) continue;
    const rev = revisions.find((r) => r.id === d.revisionId);
    out.push({
      deploymentId: d.id,
      revisionId: d.revisionId,
      revisionNumber: rev?.number,
      label: rev ? `Revision ${rev.number}` : "Deployment",
      endedAt: d.endedAt,
      x,
      summary: (rev?.message || d.changeSummary || "").trim(),
    });
  }
  return out.sort((a, b) => a.x - b.x);
}

/** "No deployments in the last hour". */
export function noMarkersText(range: MetricsRange): string {
  return `No deployments in ${RANGE_PHRASE[range]}`;
}

/* --------------------------------- copy ---------------------------------- */

export interface MetricsSnapshotLike {
  rps: number;
  p95Ms: number;
  cpuPct: number;
  memoryMiB: number;
  memoryLimitMiB: number;
  measuredAt: string;
}

export function metricValue(metric: MetricsMetric, s: MetricsSnapshotLike): number {
  switch (metric) {
    case "rps":
      return s.rps;
    case "latency_p95":
      return s.p95Ms;
    case "cpu":
      return s.cpuPct;
    case "memory":
      return s.memoryMiB;
  }
}

/** The sentence under the chart, true to the latest figure. */
export function metricCaption(metric: MetricsMetric, s: MetricsSnapshotLike): string {
  const at = utcClock(s.measuredAt);
  const when = at ? ` at ${at} UTC` : "";
  switch (metric) {
    case "latency_p95":
      return `95% of requests finished within ${formatMetric("latency_p95", s.p95Ms)}`;
    case "rps":
      return `${formatMetric("rps", s.rps)} requests per second${when}`;
    case "cpu":
      return `${formatMetric("cpu", s.cpuPct)} of CPU in use across instances${when}`;
    case "memory":
      return `${formatMetric("memory", s.memoryMiB)} of ${formatMetric("memory", s.memoryLimitMiB)} memory in use per instance${when}`;
  }
}

export interface MetricTile {
  metric: MetricsMetric;
  label: string;
  value: string;
  /** "of 512 MiB" */
  meta?: string;
}

export function metricTiles(s: MetricsSnapshotLike): MetricTile[] {
  return METRICS_METRICS.map((metric) => ({
    metric,
    label: METRIC_LABEL[metric],
    value: formatMetric(metric, metricValue(metric, s)),
    ...(metric === "memory" ? { meta: `of ${formatMetric("memory", s.memoryLimitMiB)}` } : {}),
  }));
}

/** Y-axis labels: response time reads in seconds once the axis passes 1 s ("0.5 s"), zero as "0 ms". */
export function axisFormatter(metric: MetricsMetric, maxY: number): (y: number) => string {
  if (metric === "latency_p95" && maxY >= 1000)
    return (y) => (y === 0 ? "0 ms" : `${Number.parseFloat((y / 1000).toFixed(2))} s`);
  return (y) => formatMetric(metric, y);
}

/** Accessible name of the chart: "api response time · p95, last hour". */
export function chartLabel(serviceName: string, metric: MetricsMetric, range: MetricsRange): string {
  return `${serviceName} ${METRIC_LABEL[metric].toLowerCase()}, ${RANGE_PHRASE[range]}`;
}

/** "production" → "Production". */
export function envTitle(name: string | undefined): string {
  if (!name) return "";
  return name.charAt(0).toUpperCase() + name.slice(1);
}
