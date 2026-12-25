import { z } from "zod";
import { db, q, revisionManifestAsync } from "@/lib/db/store";
import { ApiError, requireWorkspace, resolveActor, route, scopedEnvironment } from "@/lib/server/context";
import { dashboardLogs, dashboardMetrics, readDashboardFixture } from "@/lib/observability/dashboard-local";
import { awsDashboardLogs, awsDashboardMetrics, unavailableLogs, unavailableMetrics } from "@/lib/observability/dashboard-aws";
import { parsePosition } from "@/lib/observability/aws-log-pages";
import { liveRequest, providerName } from "@/lib/observability/live-scope";
import type { DashboardLogsResponse, DashboardMetricsResponse } from "@/lib/view/dashboard-observability";
import { signalUnavailable } from "@/lib/view/project-views-signals";
import { runningNodes } from "@/lib/view/project-views-model";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const key = z.string().regex(/^[a-zA-Z0-9_.:~-]{1,128}$/);
const common = { service: key.optional(), revision: key.optional() };
const querySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("metrics"), ...common, range: z.enum(["15m", "1h", "24h"]).default("1h") }).strict(),
  z.object({ kind: z.literal("logs"), ...common,
    level: z.enum(["all", "warn"]).default("all"), since: z.iso.datetime({ offset: true }).optional(),
    cursor: key.optional(), entry: key.optional() }).strict(),
]);

/**
 * Viewer read of the deployed scope only. An AWS environment is read from CloudWatch, a Sandbox one from its local
 * fixture, anything else says why it has nothing. No provider ever stands in for another; GET cannot save rules.
 */
export const GET = route<{ id: string }>({ workspaceRole: "viewer" }, async (req, { id }) => {
  const workspace = requireWorkspace();
  const environment = scopedEnvironment(id);
  const params = req.nextUrl.searchParams;
  if (new Set(params.keys()).size !== params.size) throw new ApiError("Invalid telemetry filter.", 400);
  const parsed = querySchema.safeParse(Object.fromEntries(params));
  if (!parsed.success) throw new ApiError("Invalid telemetry filter.", 400);
  const query = parsed.data;
  const revision = environment.deployedRevisionId ? q.revision(environment.deployedRevisionId) : undefined;
  if (query.revision && (!revision || query.revision !== revision.id)) throw new ApiError("The selected revision is no longer deployed.", 409);
  const manifest = revision && revision.projectId === environment.projectId ? await revisionManifestAsync(revision.id) : undefined;
  if (!revision || !manifest) {
    const empty = { source: null, state: "missing", environmentId: environment.id } as const;
    return query.kind === "metrics"
      ? { ...empty, serviceId: query.service ?? null, range: query.range, rows: [] } satisfies DashboardMetricsResponse
      : { ...empty, query: params.toString(), entry: null, lines: [], nextCursor: null } satisfies DashboardLogsResponse;
  }
  const services = runningNodes(manifest).filter((node) => node.nodeType === "service").map((node) => node.id);
  if (query.service && !services.includes(query.service)) throw new ApiError("Service is not in the deployed revision.", 404);
  const scope = { workspaceId: workspace.id, projectId: environment.projectId, environmentId: environment.id, revisionId: revision.id };
  const allowed = query.service ? [query.service] : services;
  const now = Date.now();
  const connection = q.connection(environment.connectionId);
  const own = connection?.workspaceId === workspace.id ? connection : undefined;
  const filters = query.kind === "logs" ? { service: query.service ?? null, since: query.since ?? null, level: query.level,
    cursor: query.cursor ?? null, entry: query.entry ?? null } : undefined;
  if (own?.provider === "aws") {
    if ([query.kind === "logs" ? query.cursor : undefined, query.kind === "logs" ? query.entry : undefined].some((at) => at && !parsePosition(at)))
      throw new ApiError("Invalid telemetry filter.", 400);
    const live = liveRequest({ workspaceId: workspace.id, actor: await resolveActor(req), environment, revisionId: revision.id, manifest });
    return filters
      ? awsDashboardLogs(live, scope, db().deployments, allowed, filters, params.toString(), now)
      : awsDashboardMetrics(live, scope, services, query.service ?? null, query.kind === "metrics" ? query.range : "1h", now);
  }
  if (own?.provider !== "sandbox") {
    const reason = (kind: "logs" | "metrics") => signalUnavailable(kind, own ? "provider_unsupported" : "connection_missing",
      own ? providerName(own.provider) : undefined);
    return query.kind === "metrics" ? unavailableMetrics(scope, allowed, query.service ?? null, query.range, reason("metrics"), now)
      : unavailableLogs(scope, params.toString(), reason("logs"));
  }
  const source = await readDashboardFixture(scope, environment.class === "sandbox");
  return query.kind === "metrics"
    ? dashboardMetrics(scope, allowed, query.service ?? null, query.range, source, now)
    : dashboardLogs(scope, allowed, filters!, params.toString(), source, now);
});
