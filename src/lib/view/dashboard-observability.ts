/** Wire format for the redesign's scoped telemetry. No client-side generation. */
import type { SignalUnavailable } from "./project-views-signals";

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
  /** the ECS task that wrote it, shortened */
  task?: string;
  /** the revision that wrote it; null when a rollout or a failed deployment makes that unknowable */
  revisionId?: string | null;
}
type Metadata = {
  environmentId: string;
  revisionId?: string;
  source: "local_fixture" | "aws" | null;
  state: ObservationState;
  /** the exact reason behind a state that is not `fresh`, when the server has one */
  reason?: SignalUnavailable | null;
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
  /** services that could not be read while others could */
  failed?: { serviceId: string; reason: SignalUnavailable }[];
};
export const FIXTURE_LABEL = "Local fixture · not live";
export const AWS_LABEL = "Read from CloudWatch";

const NOTE: Record<ObservationState, string> = {
  fresh: FIXTURE_LABEL,
  unconfigured: "No telemetry source connected.",
  missing: "No matching telemetry in this window.",
  stale: "Telemetry is stale. No current value is shown.",
  forbidden: "Access to this telemetry was refused.",
  failed: "The telemetry read failed.",
};
export function observationNote(state: ObservationState | undefined, from?: { source?: Metadata["source"]; reason?: SignalUnavailable | null }): string {
  if (state === undefined) return "Loading telemetry…";
  if (state === "fresh" && from?.source === "aws") return AWS_LABEL;
  if (state !== "fresh" && from?.reason) return `${from.reason.message} ${from.reason.fix}`;
  return NOTE[state];
}
/** One figure's note: its own state, in the words of the source that was read. */
export function readingNote(reading: DashboardReading | undefined, read: { state?: ObservationState; data?: Pick<Metadata, "source" | "reason" | "state"> }): string {
  const state = reading?.state ?? read.state;
  // The answer's reason explains the whole read; it is wrong for one missing figure among others that arrived.
  const reason = read.data?.state === "fresh" || read.data?.state === "stale" ? null : read.data?.reason;
  if (state === "unconfigured" && read.data?.source === "aws") return "Zenith has no recorded source for this figure.";
  return observationNote(state, { source: read.data?.source, reason });
}
/** Chart labels name where the samples came from. */
export const sourceSuffix = (source: Metadata["source"] | undefined): string => source === "local_fixture" ? " (local fixture)" : "";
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
