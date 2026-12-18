/** Wire format for the redesign's scoped telemetry. No client-side generation. */
export const DASHBOARD_METRICS = ["latency_p95", "cpu", "errors", "rps", "memory"] as const;
export type DashboardMetric = typeof DASHBOARD_METRICS[number];
export const DASHBOARD_RANGES_MS = { "15m": 900_000, "1h": 3_600_000, "24h": 86_400_000 };
export type DashboardRange = keyof typeof DASHBOARD_RANGES_MS;
export type ObservationState = "fresh" | "unconfigured" | "missing" | "stale" | "forbidden" | "failed";
export type UnavailableObservation = Exclude<ObservationState, "fresh">;
export interface ObservationScope {
  workspaceId: string;
  projectId: string;
  environmentId: string;
  revisionId: string;
}
export interface DashboardPoint { t: string; v: number }
export type DashboardReading =
  | { state: "fresh"; value: number; at: string; points: DashboardPoint[]; baseline?: number }
  | { state: UnavailableObservation; at?: string };
export interface DashboardLog {
  id: string;
  serviceId: string;
  ts: string;
  level: "info" | "warn" | "error";
  message: string;
}
type Metadata = {
  environmentId: string;
  revisionId?: string;
  source: "local_fixture" | null;
  state: ObservationState;
};
export type DashboardMetricsResponse = Metadata & {
  range: DashboardRange;
  serviceId: string | null;
  rows: { serviceId: string; signals: Record<DashboardMetric, DashboardReading> }[];
};
export type DashboardLogsResponse = Metadata & {
  query: string;
  lines: DashboardLog[];
  entry: DashboardLog | null;
  nextCursor: string | null;
};
export const FIXTURE_LABEL = "Local fixture · not live";

const NOTE: Record<ObservationState, string> = {
  fresh: FIXTURE_LABEL,
  unconfigured: "No telemetry source connected.",
  missing: "No matching telemetry in this window.",
  stale: "Telemetry is stale. No current value is shown.",
  forbidden: "Access to this telemetry was refused.",
  failed: "The telemetry read failed.",
};
export function observationNote(state: ObservationState | undefined): string {
  return state === undefined ? "Loading telemetry…" : NOTE[state];
}
export function observationValue(reading: DashboardReading | undefined): number | undefined {
  return reading?.state === "fresh" ? reading.value : undefined;
}

export const THRESHOLD_METRICS = ["latency_p95", "cpu", "errors"] as const;
export type ThresholdMetric = typeof THRESHOLD_METRICS[number];
export const THRESHOLD_LIMITS: Record<ThresholdMetric, number> = { latency_p95: 120_000, cpu: 100, errors: 100 };
/** In-memory preview for the chosen service: never a stored rule or notification. */
export function previewThreshold(metric: ThresholdMetric, threshold: number, reading: DashboardReading | undefined):
  "would_fire" | "would_not_fire" | "not_evaluated" {
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > THRESHOLD_LIMITS[metric] || reading?.state !== "fresh")
    return "not_evaluated";
  return reading.value > threshold ? "would_fire" : "would_not_fire";
}
