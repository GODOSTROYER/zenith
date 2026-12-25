"use client";
import { useJson, type ApiError } from "./api";
import {
  DASHBOARD_METRICS, observationNote, observationValue,
  type DashboardLogsResponse, type DashboardMetric, type DashboardMetricsResponse, type DashboardRange, type ObservationState,
} from "@/lib/view/dashboard-observability";

const REFRESH_MS = 30_000;
const endpoint = (envId: string, params: URLSearchParams) =>
  "/api/environments/" + encodeURIComponent(envId) + "/dashboard-observability?" + params.toString();

const errorState = (error: ApiError | undefined): ObservationState | undefined => {
  if (!error) return undefined;
  if (error.status === 401 || error.status === 403 || error.status === 404) return "forbidden";
  return "failed";
};

export function useDashboardMetrics(envId?: string, serviceId?: string, range: DashboardRange = "1h", revisionId?: string) {
  const params = new URLSearchParams({ kind: "metrics", range });
  if (serviceId) params.set("service", serviceId);
  // Changes and remounts have independent requests, even when the env id is unchanged.
  if (revisionId) params.set("revision", revisionId);
  const read = useJson<DashboardMetricsResponse>(envId ? endpoint(envId, params) : null, REFRESH_MS);
  const payload = read.data;
  const data = !read.error && payload && payload.environmentId === envId && payload.serviceId === (serviceId ?? null) &&
    payload.range === range && (!revisionId || payload.revisionId === revisionId) ? payload : undefined;
  const state = errorState(read.error) ?? data?.state;
  return { data, state, note: observationNote(state, data), loading: !!envId && !data && !read.error, refresh: read.refresh };
}

export function useDashboardMetric(envId?: string, serviceId?: string, range: DashboardRange = "1h", revisionId?: string) {
  const read = useDashboardMetrics(serviceId ? envId : undefined, serviceId, range, revisionId);
  const signals = read.data?.rows.find((row) => row.serviceId === serviceId)?.signals;
  const values = Object.fromEntries(DASHBOARD_METRICS.map((metric) => [metric, observationValue(signals?.[metric])])) as
    Partial<Record<DashboardMetric, number>>;
  return { ...read, signals, values };
}

export function useDashboardLogs(envId: string | undefined, filter: {
  service?: string; since?: string; level: "all" | "warn"; cursor?: string; entry?: string; revisionId?: string;
}) {
  const params = new URLSearchParams({ kind: "logs", level: filter.level });
  if (filter.service) params.set("service", filter.service);
  if (filter.since) params.set("since", filter.since);
  if (filter.cursor) params.set("cursor", filter.cursor);
  if (filter.entry) params.set("entry", filter.entry);
  if (filter.revisionId) params.set("revision", filter.revisionId);
  // Don't poll a historical page; a selected line never pulls in a new head.
  const read = useJson<DashboardLogsResponse>(envId ? endpoint(envId, params) : null, filter.cursor || filter.entry ? 0 : REFRESH_MS);
  const payload = read.data;
  const data = !read.error && payload && payload.environmentId === envId && payload.query === params.toString() &&
    (!filter.revisionId || payload.revisionId === filter.revisionId) ? payload : undefined;
  const state = errorState(read.error) ?? data?.state;
  return { data, state, note: observationNote(state, data), loading: !!envId && !data && !read.error, refresh: read.refresh };
}
