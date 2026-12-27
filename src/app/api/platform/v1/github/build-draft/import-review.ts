/**
 * The import review, served by the build-draft route (not a route module).
 *
 * GET  build-draft?projectId=  What the draft builds from GitHub: the pinned commit, the
 *      findings with file and line, the open questions, and whether Zenith still has access. Any workspace member.
 * POST build-draft?step=inspect { projectId, serviceId, branch?, root? }  Inspect the service's pinned commit and keep the findings (admin,
 *      like every other read of repository content). Nothing builds or deploys, and no draft field changes.
 * POST build-draft?step=acknowledge { projectId, serviceId, digest }  One person accepts exactly the open questions
 *      they were shown (editor). The digest is recomputed from the current draft and record; it is not a permission.
 */
import { z } from "zod";
import { platformDb } from "@/lib/controlplane/db/open";
import { db } from "@/lib/db/store";
import { route } from "@/lib/server/request";
import { acknowledgeImport, listImportReviews, recordImportReview } from "@/lib/sources/github/import-review";
import { createGithubSourceInspector } from "@/lib/sources/github/inspect";
import { refreshGithubBindings } from "@/lib/sources/github/reconcile";
import { createGithubSourceStore } from "@/lib/sources/github/store";
import { GithubSourceError, repository } from "@/lib/sources/github/types";
import { githubBuildRepository } from "@/lib/view/github-build-draft";
import { browserCaller, currentAdminMutation } from "../_lib/admin";
import { githubErrorResponse, jsonResponse, readSmallJson } from "../_lib/json";

const Id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const Body = z.object({ projectId: Id, serviceId: Id, branch: z.string().min(1).max(250).optional(), root: z.string().max(200).optional() }).strict();
const Acknowledge = z.object({ projectId: Id, serviceId: Id, digest: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const inspect = createGithubSourceInspector({ db: platformDb });

function draft(workspaceId: string, projectId: string) {
  const project = db().projects.find(p => p.workspaceId === workspaceId && p.id === projectId);
  if (!project) throw new GithubSourceError("refused", "Select a project in this workspace.");
  return project;
}

export const readImportReview = route({ workspaceRole: "viewer" }, async req => {
  const caller = await browserCaller(req, false);
  try {
    const query = req.nextUrl.searchParams;
    const id = Id.safeParse(query.get("projectId"));
    if (query.size !== 1 || !id.success) throw new GithubSourceError("invalid");
    const project = draft(caller.workspaceId, id.data), handle = await platformDb(), store = createGithubSourceStore(handle);
    // A webhook can be lost. Ask GitHub about connections not confirmed lately before saying "connected".
    const names = new Set(project.workingManifest.services.flatMap(s => s.source.type === "git" ? [githubBuildRepository(s.source.repo) ?? ""] : []).filter(Boolean));
    const ids: string[] = [];
    for (const name of names) { const [owner, repo] = name.split("/"); const state = await store.getState(caller.workspaceId, repository(owner, repo)); if (state && !state.revoked) ids.push(state.bindingId); }
    await refreshGithubBindings(handle, caller.workspaceId, ids, { signal: req.signal });
    return jsonResponse(await listImportReviews(handle, project));
  } catch (error) { return githubErrorResponse(error); }
});

export const inspectForImport = route({ workspaceRole: "admin" }, async req => {
  const caller = await browserCaller(req, true);
  try {
    const body = Body.safeParse(await readSmallJson(req, ["step"]));
    if (!body.success) throw new GithubSourceError("invalid");
    const { projectId, ...input } = body.data;
    const project = draft(caller.workspaceId, projectId), handle = await platformDb();
    await recordImportReview(handle, { project, ...input, actorId: caller.principal.id, signal: AbortSignal.any([req.signal, AbortSignal.timeout(60_000)]) }, async request => {
      const seen = await inspect(request);
      // GitHub took time to answer: the person must still be an admin before anything is kept.
      await currentAdminMutation(req, caller, true, async () => undefined);
      return seen;
    });
    return jsonResponse(await listImportReviews(handle, draft(caller.workspaceId, projectId)));
  } catch (error) { return githubErrorResponse(error); }
});

export const acknowledgeImportReview = route({ workspaceRole: "editor" }, async req => {
  const caller = await browserCaller(req, true);
  try {
    const body = Acknowledge.safeParse(await readSmallJson(req, ["step"]));
    if (!body.success) throw new GithubSourceError("invalid");
    const project = draft(caller.workspaceId, body.data.projectId), handle = await platformDb();
    await acknowledgeImport(handle, { project, serviceId: body.data.serviceId, digest: body.data.digest, actorId: caller.principal.id });
    return jsonResponse(await listImportReviews(handle, project));
  } catch (error) { return githubErrorResponse(error); }
});
