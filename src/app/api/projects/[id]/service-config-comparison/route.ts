import { db, revisionManifestAsync } from "@/lib/db/store";
import { clampRetryAfter, isBackpressureError } from "@/lib/ops/errors";
import { demoAuthActive, refuseIfAuthUnconfigured } from "@/lib/server/auth-mode";
import { ApiError, currentRequest, json, requireWorkspace, route, scopedProject } from "@/lib/server/context";
import { serviceConfigComparison } from "@/lib/view/service-config-comparison";

export const dynamic = "force-dynamic";
const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value);
const hidden = () => new ApiError("Comparison unavailable.", 404);
const stale = () => new ApiError("The recorded comparison changed.", 409);
const roleCanRead = (role: string) => ["viewer", "editor", "admin"].includes(role);
const scopeKeys = new Set(["environmentId", "serviceId", "revisionId", "principalId", "workspaceId"]);

function safeFailure(error: unknown) {
  const status = isBackpressureError(error)
    ? ([402, 429, 503].includes(error.status) ? error.status : 503)
    : (error instanceof ApiError ? error.status : 503);
  const message = status === 401 ? "Sign in to compare configuration." :
    status === 403 || status === 404 ? "Comparison unavailable." :
    status === 409 ? "The recorded comparison changed." : "The comparison could not be read.";
  const result = json({ error: { message } }, status);
  if (isBackpressureError(error)) result.headers.set("retry-after", String(clampRetryAfter(error.retryAfterSec)));
  return result;
}

/** A comparison read, not the revision inspector. Never put a historic manifest or entry value on this wire. */
export const GET = route<{ id: string }>({ errorResponse: safeFailure }, async (req, { id }) => {
  const params = req.nextUrl.searchParams;
  const once = (name: string) => params.getAll(name).length === 1 ? params.get(name)! : undefined;
  const environmentId = once("environmentId"), serviceId = once("serviceId"), revisionId = once("revisionId");
  if (!validId(id) || !validId(environmentId) || !validId(serviceId) || !validId(revisionId)
    || [...params.keys()].some(k => !scopeKeys.has(k))) throw hidden();

  const authorize = () => {
    const state = currentRequest(), person = state?.user;
    if (!person && !demoAuthActive()) {
      refuseIfAuthUnconfigured();
      throw new ApiError("Sign in to compare configuration.", 401);
    }
    const workspace = requireWorkspace();
    if (person && (!state?.member || state.member.id !== person.id || state.member.workspaceId !== workspace.id
      || !roleCanRead(state.member.role)
      || !db().members.some(m => m.id === person.id && m.workspaceId === workspace.id && roleCanRead(m.role))))
      throw new ApiError("Comparison unavailable.", 403);
    const principalId = person?.id ?? "local";
    if ((params.has("workspaceId") && once("workspaceId") !== workspace.id)
        || (params.has("principalId") && once("principalId") !== principalId)) throw hidden();
    const p = scopedProject(id);
    if (p.id !== id || p.workspaceId !== workspace.id) throw hidden();
    const envs = db().environments.filter(e => e.id === environmentId && e.projectId === p.id);
    if (envs.length !== 1) throw hidden();
    const env = envs[0];
    if (env.deployedRevisionId !== revisionId) throw stale();
    const matches = db().revisions.filter(r => r.id === revisionId);
    const rev = matches.length === 1 && matches[0].projectId === p.id ? matches[0] : undefined;
    const services = p.workingManifest?.services;
    const found = Array.isArray(services) ? services.filter(s => s?.id === serviceId) : [];
    if (found.length === 0) throw hidden();
    return { principalId, workspaceId: workspace.id, project: p, env, service: found.length === 1 ? found[0] : undefined, rev };
  };
  const before = authorize();
  const snapshot = before.rev && before.service ? await revisionManifestAsync(revisionId) : undefined;
  // The file store can change while a durable read is in flight. A changed env,
  // ACL, selected service, or revision cannot inherit the older snapshot.
  const now = authorize();
  if (now.workspaceId !== before.workspaceId || now.principalId !== before.principalId
    || (!!now.rev !== !!before.rev) || (now.rev && before.rev && now.rev.number !== before.rev.number)) throw stale();
  const comparison = !now.service || !now.rev || !snapshot
    ? { kind: "unavailable" } as const
    : serviceConfigComparison(now.project.id, now.env, now.service, { id: now.rev.id, projectId: now.rev.projectId, number: now.rev.number, manifest: snapshot });
  return json({ workspaceId: now.workspaceId, principalId: now.principalId, projectId: now.project.id, environmentId, serviceId, revisionId, comparison });
});
