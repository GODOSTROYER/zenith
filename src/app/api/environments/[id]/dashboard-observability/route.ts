import { z } from "zod";
import { q, revisionManifestAsync } from "@/lib/db/store";
import { ApiError, requireWorkspace, route, scopedEnvironment } from "@/lib/server/context";
import { isLocalSandboxScope } from "@/lib/observability/local-sandbox";
import { dashboardLogs, dashboardMetrics, readDashboardFixture } from "@/lib/observability/dashboard-local";
import type { DashboardLogsResponse, DashboardMetricsResponse } from "@/lib/view/dashboard-observability";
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

/** Viewer read of the deployed scope only. No fallback provider; GET cannot save rules. */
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
  const connection = q.connection(environment.connectionId);
  const source = await readDashboardFixture(scope, isLocalSandboxScope(workspace.id, environment, connection, manifest));
  const now = Date.now();
  return query.kind === "metrics"
    ? dashboardMetrics(scope, allowed, query.service ?? null, query.range, source, now)
    : dashboardLogs(scope, allowed, {
        service: query.service ?? null, since: query.since ?? null, level: query.level,
        cursor: query.cursor ?? null, entry: query.entry ?? null,
      }, params.toString(), source, now);
});
