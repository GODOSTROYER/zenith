import {digest} from "@/lib/controlplane/digest";
import { z } from "zod";
import { currentProductRoleResolver } from "@/lib/capabilities/current-product-roles";
import { platformDb } from "@/lib/controlplane/db/open";
import { db } from "@/lib/db/store";
import { ApiError } from "@/lib/server/errors";
import { route } from "@/lib/server/request";
import { buildCtx } from "@/lib/server/scope";
import { readReviewedGithubSource,retainStagedGithubSource } from "@/lib/sources/github/release-source-witness";
import { createGithubBuildDraftReview } from "@/lib/sources/github/build-draft";
import { createGithubSourceInspector } from "@/lib/sources/github/inspect";
import { getProjectRepository } from "@/lib/sources/github/project-source";
import { createGithubSourceStore } from "@/lib/sources/github/store";
import { GithubSourceError } from "@/lib/sources/github/types";
import { runLifecycle } from "../../_lib/connections";
import { browserCaller, freshBrowserAdmin,safeFailure } from "../_lib/admin";
import { githubErrorResponse, jsonResponse, readSmallJson } from "../_lib/json";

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
  async hasStagedWitness(source) {
    const read=await readReviewedGithubSource(await platformDb(),{...source,source:{repo:source.repository,ref:source.commitSha,dockerfile:source.dockerfile,contextDir:source.contextDir,contextDigest:source.contextDigest}});
    return read.ok && read.witness.bindingVersion===source.bindingVersion && read.witness.sourceVersion===source.sourceVersion && !!read.witness.requirements && !!source.requirements && digest(read.witness.requirements)===digest(source.requirements);
  },
  // A reviewed change needs a current branch/ref observation, not a short-lived
  // cache hit. The inspected archive itself is still bound to an exact commit.
  inspect: createGithubSourceInspector({ db: platformDb, cache: null }),
});

export const GET = route({ workspaceRole: "admin" }, async req => {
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

export const POST = route({ workspaceRole: "admin" }, async req => {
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
        const {sourceWitness,metadataOnly,...update}=edit;
        if(!sourceWitness) throw new ApiError("No inspected source was available. Review the repository again.",409);
        const result=metadataOnly?null:await runLifecycle({ctx,via:"browser"},"project.updateManifest",update);
        if (result && !(result.body as { ok?: boolean }).ok) {
          // The existing action may report an uncertain write (for example,
          // audit persistence). The UI must check the draft before retrying.
          throw new ApiError("The draft save was not confirmed. Check the current draft before trying again.", 409);
        }
        try { await retainStagedGithubSource(await platformDb(),sourceWitness,()=>freshBrowserAdmin(req,caller,true)); }
        catch(error) {if(error instanceof ApiError) throw error;throw new ApiError("The draft may have been saved, but its source review was not retained. Recheck before deploying.",409);}
        return jsonResponse({ status: "staged", message: "The inspected source is in the draft. No build or deployment started." });
      }, req.signal,
    );
    return out;
  } catch (error) {
    if (error instanceof GithubSourceError && error.reason) return githubErrorResponse(error);
    return safeFailure(error);
  }
});
