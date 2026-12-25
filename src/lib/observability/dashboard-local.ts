/**
 * Read-only local replay for the redesigned dashboard. No broker, provider,
 * metering or notification imports; no request can choose a path or URL.
 * Without an explicit local demo fixture, never substitute dashboard samples.
 */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { env } from "@/lib/env";
import { isServerless } from "@/lib/serverless";
import { anySupabaseVariableSet, demoModeFlag } from "@/lib/supabase/env";
import { redactText } from "./redact";
import { FRESHNESS_BUDGET_MS } from "./telemetry";
import {
  DASHBOARD_METRICS, DASHBOARD_RANGES_MS,
  type DashboardReading, type DashboardMetricsResponse, type DashboardLogsResponse, type DashboardRange,
  type ObservationScope, type ObservationState, type UnavailableObservation,
} from "@/lib/view/dashboard-observability";

const id = z.string().regex(/^[a-zA-Z0-9_.:~-]{1,128}$/);
const timestamp = z.iso.datetime({ offset: true });
const scopeSchema = z.object({ workspaceId: id, projectId: id, environmentId: id, revisionId: id });
const metricSchema = z.enum(DASHBOARD_METRICS);
const fixtureSchema = z.object({
  version: z.literal(1),
  scope: scopeSchema,
  state: z.enum(["recorded", "forbidden", "failed"]),
  metrics: z.array(z.object({
    serviceId: id,
    origin: z.enum(["service", "gateway"]),
    metric: metricSchema,
    t: timestamp,
    v: z.number().finite().min(0),
  })).max(10_000).default([]),
  logs: z.array(z.object({
    id, serviceId: id, ts: timestamp, level: z.enum(["info", "warn", "error"]), message: z.string().max(4096),
  })).max(1000).default([]).refine((rows) => new Set(rows.map((r) => r.id)).size === rows.length),
});
type Fixture = z.infer<typeof fixtureSchema>;
export type DashboardSource =
  | { source: null; state: UnavailableObservation }
  | { source: "local_fixture"; state: "forbidden" | "failed"; fixture?: undefined }
  | { source: "local_fixture"; state: "recorded"; fixture: Fixture }
  | { source: "aws"; state: "recorded"; fixture: Pick<Fixture, "metrics" | "logs">; states: ReadonlyMap<string, UnavailableObservation> };

const MAX_CAPTURE_BYTES = 2 * 1024 * 1024;
const CAPTURE = "dashboard-observability.json";
const DAY = 86_400_000;
const LOG_WINDOW = DAY;
const LOG_PAGE_SIZE = 100;

const sameScope = (a: ObservationScope, b: ObservationScope) =>
  a.workspaceId === b.workspaceId && a.projectId === b.projectId &&
  a.environmentId === b.environmentId && a.revisionId === b.revisionId;

export function localDashboardReplayEnabled(): boolean {
  return (process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test") &&
    process.env.ZENITH_DASHBOARD_TELEMETRY_REPLAY === "1" &&
    demoModeFlag() === "on" && !anySupabaseVariableSet() &&
    !isServerless() && (process.env.ZENITH_STORE ?? "file") === "file";
}

/** Bounded to a regular file in the local data directory; never serve native errors or provider payloads. */
export async function readDashboardFixture(scope: ObservationScope, sandbox: boolean): Promise<DashboardSource> {
  if (!sandbox || !localDashboardReplayEnabled()) return { source: null, state: "unconfigured" };
  try {
    const file = await open(path.join(env().ZENITH_DATA, CAPTURE), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > MAX_CAPTURE_BYTES) return { source: "local_fixture", state: "failed" };
      const raw = Buffer.alloc(Math.min(info.size + 1, MAX_CAPTURE_BYTES + 1));
      let size = 0;
      while (size < raw.length) {
        const { bytesRead } = await file.read(raw, size, raw.length - size, size);
        if (!bytesRead) break;
        size += bytesRead;
      }
      // A changing file is not a complete read; fixture producers should replace atomically.
      if (size !== info.size) return { source: "local_fixture", state: "failed" };
      return classifyCapture(JSON.parse(raw.subarray(0, size).toString("utf8")), scope);
    } finally {
      await file.close();
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException)?.code;
    if (code === "ENOENT") return { source: null, state: "missing" };
    return { source: "local_fixture", state: code === "EACCES" || code === "EPERM" ? "forbidden" : "failed" };
  }
}

export function classifyCapture(value: unknown, scope: ObservationScope): DashboardSource {
  const parsed = fixtureSchema.safeParse(value);
  if (!parsed.success) return { source: "local_fixture", state: "failed" };
  const fixture = parsed.data;
  if (!sameScope(fixture.scope, scope)) return { source: null, state: "missing" };
  if (fixture.state !== "recorded") return { source: "local_fixture", state: fixture.state };
  return { source: "local_fixture", state: "recorded", fixture };
}

function mostUsefulState(states: readonly ObservationState[]): ObservationState {
  for (const state of ["fresh", "stale", "forbidden", "failed", "missing", "unconfigured"] as const)
    if (states.includes(state)) return state;
  return "missing";
}

export function dashboardMetrics(scope: ObservationScope, serviceIds: readonly string[], serviceId: string | null, range: DashboardRange, source: DashboardSource, now: number): DashboardMetricsResponse {
  const groups = new Map<string, Fixture["metrics"]>();
  if (source.state === "recorded") {
    const allowed = new Set(serviceIds);
    for (const sample of source.fixture.metrics) {
      const at = Date.parse(sample.t);
      if (sample.origin !== "service" || !allowed.has(sample.serviceId) || at > now || at < now - 7 * DAY) continue;
      if ((sample.metric === "cpu" || sample.metric === "errors") && sample.v > 100) continue;
      const key = JSON.stringify([sample.serviceId, sample.metric]);
      const group = groups.get(key) ?? [];
      group.push(sample);
      groups.set(key, group);
    }
  }
  const rows = serviceIds.map((id) => ({
    serviceId: id,
    signals: Object.fromEntries(DASHBOARD_METRICS.map((metric): [string, DashboardReading] => {
      if (source.state !== "recorded") return [metric, { state: source.state }];
      const samples = groups.get(JSON.stringify([id, metric])) ?? [];
      // Conflicting duplicate timestamps are not a legitimate measurement.
      const unique = new Map<number, number>();
      for (const sample of samples) {
        const at = Date.parse(sample.t);
        if (unique.has(at) && unique.get(at) !== sample.v) return [metric, { state: "failed" }];
        unique.set(at, sample.v);
      }
      const sorted = [...unique.entries()].sort((a, b) => a[0] - b[0]);
      const latest = sorted.at(-1);
      if (!latest) return [metric, { state: source.source === "aws" ? source.states.get(JSON.stringify([id, metric])) ?? "missing" : "missing" }];
      const at = new Date(latest[0]).toISOString();
      if (now - latest[0] > FRESHNESS_BUDGET_MS.metric) return [metric, { state: "stale", at }];
      const points = sorted.filter(([t]) => t >= now - DASHBOARD_RANGES_MS[range]).map(([t, v]) => ({ t: new Date(t).toISOString(), v }));
      const previous = sorted.slice(0, -1).map(([, value]) => value).sort((a, b) => a - b);
      const mid = Math.floor(previous.length / 2);
      const baseline = previous.length >= 3
        ? previous.length % 2 ? previous[mid] : previous[mid - 1] / 2 + previous[mid] / 2
        : undefined;
      return [metric, { state: "fresh", at, value: latest[1], points, ...(baseline === undefined ? {} : { baseline }) }];
    })) as Record<typeof DASHBOARD_METRICS[number], DashboardReading>,
  }));
  return {
    environmentId: scope.environmentId, revisionId: scope.revisionId, serviceId, range,
    source: source.source,
    state: source.state === "recorded" ? mostUsefulState(rows.flatMap((r) => Object.values(r.signals).map((s) => s.state))) : source.state,
    rows,
  };
}

type LogFilters = { service: string | null; level: "all" | "warn"; since: string | null; cursor: string | null; entry: string | null };
export function dashboardLogs(scope: ObservationScope, serviceIds: readonly string[], filters: LogFilters, query: string, source: DashboardSource, now: number): DashboardLogsResponse {
  const meta = { query, environmentId: scope.environmentId, revisionId: scope.revisionId, source: source.source };
  const blank = (state: UnavailableObservation): DashboardLogsResponse => ({ ...meta, state, lines: [], nextCursor: null, entry: null });
  if (source.state !== "recorded") return blank(source.state);
  const allowed = new Set(serviceIds);
  const visible = source.fixture.logs.filter((l) =>
    allowed.has(l.serviceId) && Date.parse(l.ts) <= now && Date.parse(l.ts) >= now - LOG_WINDOW
  ).sort((a, b) => Date.parse(b.ts) - Date.parse(a.ts) || a.id.localeCompare(b.id));
  const scoped = filters.service ? visible.filter((l) => l.serviceId === filters.service) : visible;
  const from = filters.since ? Date.parse(filters.since) : now - LOG_WINDOW;
  const matching = scoped.filter((l) => Date.parse(l.ts) >= from && (filters.level === "all" || l.level !== "info"));
  const at = filters.cursor ? matching.findIndex((l) => l.id === filters.cursor) : -1;
  if (filters.cursor && at < 0) return blank("missing");
  const page = matching.slice(at + 1, at + 1 + LOG_PAGE_SIZE);
  const selected = filters.entry ? scoped.find((l) => l.id === filters.entry) : undefined;
  const scrub = (l: typeof page[number]) => ({
    id: l.id, serviceId: l.serviceId, ts: l.ts, level: l.level, message: redactText(l.message).text,
  });
  if (!page.length && !selected) return blank("missing");
  return {
    ...meta,
    // Redacted historical log lines may be browsed, but never called current.
    state: page[0] ? now - Date.parse(page[0].ts) > FRESHNESS_BUDGET_MS.log ? "stale" : "fresh"
      : selected && now - Date.parse(selected.ts) > FRESHNESS_BUDGET_MS.log ? "stale" : "fresh",
    lines: [...page].reverse().map(scrub),
    entry: selected ? scrub(selected) : null,
    nextCursor: at + 1 + page.length < matching.length ? page.at(-1)?.id ?? null : null,
  };
}
