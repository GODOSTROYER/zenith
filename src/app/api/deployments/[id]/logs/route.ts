/**
 * A deployment's recorded journal: Zenith's own notes and, for a build Zenith started, that build's output.
 *
 * Build output needs the reader's own `logs.read` decision; without it the notes and steps still come back, with
 * the reason. Asking for it also brings the build output up to date. That is bounded and shared between viewers, and the
 * answer never waits long for it: what is already recorded is shown, and the next read has more.
 */
import { buildLogScope } from "@/lib/observability/live-scope";
import { buildLogAccess, refreshBuildLogs } from "@/lib/observability/build-logs";
import { ApiError, json, requireWorkspace, resolveActor, route, scopedDeployment } from "@/lib/server/context";
import { readDeploymentLogSnapshot } from "@/lib/server/deployment-log-journal";
import type { ProviderOutput } from "@/lib/view/deployment-log-journal";

export const dynamic = "force-dynamic";
const WAIT_MS = 4000;

export const GET = route<{ id: string }>(async (req, { id }) => {
  const workspace = requireWorkspace();
  const deployment = scopedDeployment(id);
  const views = req.nextUrl.searchParams.getAll("view");
  const view = views[0] ?? "deployment";
  if (views.length > 1 || (view !== "deployment" && view !== "build"))
    throw new ApiError("Choose the deployment or build journal.", 400);
  const befores = req.nextUrl.searchParams.getAll("before"), before = befores.length ? Number(befores[0]) : undefined;
  if (befores.length > 1 || (before !== undefined && (!/^\d{1,15}$/.test(befores[0]))))
    throw new ApiError("Choose a line number to read back from.", 400);

  const scope = buildLogScope(workspace.id, await resolveActor(req), deployment);
  const access = scope && await buildLogAccess(scope), buildOutput = access?.allowed === true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A server without the platform store never launched a provider build.
  const output: ProviderOutput = access?.allowed === false && access.reason.code !== "platform_unavailable" ? { state: "unavailable", reason: access.reason }
    : scope && buildOutput ? await Promise.race([refreshBuildLogs(scope),
    new Promise<ProviderOutput>((resolve) => { timer = setTimeout(() => resolve({ state: "collecting" }), WAIT_MS); })]) : { state: "not-collected" };
  clearTimeout(timer);
  try {
    return json(await readDeploymentLogSnapshot(workspace.id, deployment, view, req.signal, { before, output, buildOutput }));
  } catch {
    throw new ApiError("The deployment journal could not be read.", 503, {
      fix: "Retry the journal read. This does not retry the deployment.",
    });
  }
});
