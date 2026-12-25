/** Live AWS answers in the dashboard's own wire format. The route has already scoped the environment. */
import type { Deployment } from "@/lib/domain/types";
import { DASHBOARD_RANGES_MS, type DashboardLogsResponse, type DashboardMetricsResponse, type DashboardRange, type ObservationScope } from "@/lib/view/dashboard-observability";
import { signalUnavailable, type SignalUnavailable } from "@/lib/view/project-views-signals";
import { dashboardMetrics } from "./dashboard-local";
import { liveLogs, liveMetrics, observationStateOf, type LiveRequest } from "./live";
import { revisionAt, revisionStart } from "./log-attribution";

const DAY = 86_400_000;
/** Oldest instant a request may reach back to, whatever it asks for. */
export const LOG_LOOKBACK_MAX_MS = 7 * DAY;

export interface LogFilters { service: string | null; level: "all" | "warn"; since: string | null; cursor: string | null; entry: string | null }

/** A state with no lines or readings, carrying its reason. */
export function unavailableLogs(scope: ObservationScope, query: string, reason: SignalUnavailable): DashboardLogsResponse {
  return { environmentId: scope.environmentId, revisionId: scope.revisionId, source: null, query, state: observationStateOf(reason.code), reason, lines: [], entry: null, nextCursor: null };
}
export function unavailableMetrics(scope: ObservationScope, serviceIds: readonly string[], serviceId: string | null, range: DashboardRange, reason: SignalUnavailable, now: number): DashboardMetricsResponse {
  return { ...dashboardMetrics(scope, serviceIds, serviceId, range, { source: null, state: observationStateOf(reason.code) }, now), reason };
}

export async function awsDashboardLogs(req: LiveRequest, scope: ObservationScope, deployments: readonly Deployment[], serviceIds: readonly string[], filters: LogFilters, query: string, now: number): Promise<DashboardLogsResponse> {
  const asked = filters.since ? Date.parse(filters.since) : now - DAY;
  // The screen is about the live revision, so nothing from before its own deployment began.
  const from = Math.max(asked, now - LOG_LOOKBACK_MAX_MS, revisionStart(deployments, scope.environmentId, scope.revisionId) ?? 0);
  // Whole minutes, so many viewers of "the last day" share one read.
  const answer = await liveLogs(req, { services: serviceIds, from: Math.floor(from / 60_000) * 60_000, warnOnly: filters.level === "warn",
    ...(filters.cursor ? { cursor: filters.cursor } : {}), ...(filters.entry ? { entry: filters.entry } : {}) });
  if (!answer.ok) return unavailableLogs(scope, query, answer.reason);
  const { lines, entry, nextCursor, failed } = answer.value;
  const attributed = <T extends { ts: string }>(l: T) => ({ ...l, revisionId: revisionAt(deployments, scope.environmentId, Date.parse(l.ts)) });
  const empty = !lines.length && !entry;
  return {
    environmentId: scope.environmentId, revisionId: scope.revisionId, source: "aws", query,
    state: empty ? "missing" : "fresh",
    reason: empty ? signalUnavailable("logs", "no_data_yet", "CloudWatch") : null,
    lines: [...lines].reverse().map(attributed), entry: entry ? attributed(entry) : null, nextCursor,
    failed: failed.map((f) => ({ serviceId: f.serviceId, reason: signalUnavailable("logs", f.code, "AWS") })),
  };
}

export async function awsDashboardMetrics(req: LiveRequest, scope: ObservationScope, allServiceIds: readonly string[], serviceId: string | null, range: DashboardRange, now: number): Promise<DashboardMetricsResponse> {
  const wanted = serviceId ? [serviceId] : allServiceIds;
  // Read every service at once, so opening one after another costs one read and not one each.
  const answer = await liveMetrics(req, allServiceIds, DASHBOARD_RANGES_MS[range]);
  if (!answer.ok) return unavailableMetrics(scope, wanted, serviceId, range, answer.reason, now);
  const out = dashboardMetrics(scope, wanted, serviceId, range, { source: "aws", state: "recorded", states: answer.value.states,
    fixture: { metrics: answer.value.samples.map((s) => ({ ...s, origin: "service" as const })), logs: [] } }, now);
  return out.state === "missing" ? { ...out, reason: signalUnavailable("metrics", "no_data_yet", "CloudWatch") } : out;
}
