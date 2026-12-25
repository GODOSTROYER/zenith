import { z } from "zod";
import { currentProductRoleResolver } from "@/lib/capabilities/current-product-roles";
import { platformDb } from "@/lib/controlplane/db/open";
import { db } from "@/lib/db/store";
import { ApiError } from "@/lib/server/errors";
import { route } from "@/lib/server/request";
import { buildCtx } from "@/lib/server/scope";
import { createGithubBuildDraftReview } from "@/lib/sources/github/build-draft";
import { latestImport } from "@/lib/sources/github/import-review";
import { createGithubSourceInspector } from "@/lib/sources/github/inspect";
import { getProjectRepository } from "@/lib/sources/github/project-source";
import { createGithubSourceStore } from "@/lib/sources/github/store";
import { GithubSourceError } from "@/lib/sources/github/types";
import { runLifecycle } from "../../_lib/connections";
import { browserCaller, safeFailure } from "../_lib/admin";
import { githubErrorResponse, jsonResponse, readSmallJson } from "../_lib/json";
import { acknowledgeImportReview, inspectForImport, readImportReview } from "./import-review";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const Hash = z.string().regex(/^[a-f0-9]{64}$/);
const scopeFields = { projectId: Id, serviceId: Id };
const Stage = z.object({ ...scopeFields, draftDigest: Hash, reviewDigest: Hash }).strict();

const review = createGithubBuildDraftReview({
  readProject: (workspaceId, projectId) => db().projects.find(p => p.workspaceId === workspaceId && p.id === projectId),
  async readAttachment(workspaceId, projectId) {
    const handle = await platformDb();
    const { source } = await getProjectRepository(handle, workspaceId, projectId);
    if (!source || source.revoked) return null;
    const state = await createGithubSourceStore(handle).getState(workspaceId, { bindingId: source.bindingId });
    if (!state || state.revoked || state.nameCurrent === false || state.binding.repositoryId !== source.repositoryId ||
      `${state.binding.owner}/${state.binding.repo}` !== source.repository) return null;
    return { source, bindingVersion: state.binding.version };
  },
  readImport: async (workspaceId, projectId, serviceId) => latestImport(await platformDb(), workspaceId, projectId, serviceId),
  // A reviewed change needs a current branch/ref observation, not a short-lived
  // cache hit. The inspected archive itself is still bound to an exact commit.
  inspect: createGithubSourceInspector({ db: platformDb, cache: null }),
});

const previewRefresh = route({ workspaceRole: "admin" }, async req => {
  const caller = await browserCaller(req, false);
  try {
    const query = req.nextUrl.searchParams;
    if (query.size !== 2 || query.getAll("projectId").length !== 1 || query.getAll("serviceId").length !== 1)
      throw new GithubSourceError("invalid");
    const scope = z.object(scopeFields).safeParse(Object.fromEntries(query));
    if (!scope.success) throw new GithubSourceError("invalid");
    const preview = await review.preview({ workspaceId: caller.workspaceId, ...scope.data }, req.signal);
    return jsonResponse(preview);
  } catch (error) {
    if (error instanceof GithubSourceError && error.reason) return githubErrorResponse(error);
    return safeFailure(error);
  }
});

const stageRefresh = route({ workspaceRole: "admin" }, async req => {
  const caller = await browserCaller(req, true);
  try {
    const body = Stage.safeParse(await readSmallJson(req));
    if (!body.success) throw new GithubSourceError("invalid");
    const { projectId, serviceId, draftDigest, reviewDigest } = body.data;
    const out = await review.stage(
      { workspaceId: caller.workspaceId, projectId, serviceId }, { draftDigest, reviewDigest },
      async () => {
        const current = await browserCaller(req, true);
        if (current.workspaceId !== caller.workspaceId || current.principal.id !== caller.principal.id ||
          (await currentProductRoleResolver({ signal: req.signal }).resolve(current.principal, current.workspaceId)).role !== "admin")
          throw new ApiError("Current workspace admin access is required.", 403);
      },
      async edit => {
        const ctx = buildCtx({ projectId }, { type: "user", id: caller.principal.id, name: caller.principal.name });
        const result = await runLifecycle({ ctx, via: "browser" }, "project.updateManifest", edit);
        if (!(result.body as { ok?: boolean }).ok) {
          // The existing action may report an uncertain write (for example,
          // audit persistence). The UI must check the draft before retrying.
          throw new ApiError("The draft save was not confirmed. Check the current draft before trying again.", 409);
        }
        return jsonResponse({ status: "staged", message: "The inspected source is in the draft. No build or deployment started." });
      }, req.signal,
    );
    return out;
  } catch (error) {
    if (error instanceof GithubSourceError && error.reason) return githubErrorResponse(error);
    return safeFailure(error);
  }
});

/** Each request resolves to one guarded handler with its own role; an unknown shape falls to the admin one, which refuses it. */
export const GET: typeof previewRefresh = (req, ctx) =>
  (req.nextUrl.searchParams.has("serviceId") ? previewRefresh : readImportReview)(req, ctx);
export const POST: typeof stageRefresh = (req, ctx) => {
  const step = req.nextUrl.searchParams.get("step");
  return (step === "inspect" ? inspectForImport : step === "acknowledge" ? acknowledgeImportReview : stageRefresh)(req, ctx);
};
