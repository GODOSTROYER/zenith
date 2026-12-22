/**
 * GET /api/platform/v1/github/inspect?ref=<ref>[&root=<subdir>][&repository=<owner/name>]
 * Static build detection (monorepo roots, Dockerfile, buildpack) for the workspace's bound
 * repository, or a PUBLIC repository when the workspace has no binding. Human admin browser
 * only. Source is read as text through the installation-scoped immutable access; nothing in the
 * repository is executed or written to disk on this host. A revoked binding is refused.
 */
import type { NextRequest } from "next/server";
import { platformDb } from "@/lib/controlplane/db/open";
import { route } from "@/lib/server/request";
import { createGithubSourceInspector } from "@/lib/sources/github/inspect";
import { createGithubSourceStore } from "@/lib/sources/github/store";
import { GithubSourceError, repository } from "@/lib/sources/github/types";
import { importInspectionResponse } from "@/lib/sources/github/import-inspection";
import { scopedProject } from "@/lib/server/scope";
import { browserCaller, freshBrowserAdmin } from "../_lib/admin";
import { jsonResponse, githubErrorResponse } from "../_lib/json";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const inspector = createGithubSourceInspector({ db: platformDb });

function single(req: NextRequest, key: string): string | undefined {
  const values = req.nextUrl.searchParams.getAll(key);
  if (values.length > 1) throw new GithubSourceError("invalid");
  return values[0];
}

export const GET = route({ workspaceRole: "admin" }, async (req) => {
  const caller = await browserCaller(req, false);
  try {
    if ([...req.nextUrl.searchParams.keys()].some(key => !["ref", "root", "repository", "contextDir", "accessKind", "importProject", "importBranch"].includes(key))) throw new GithubSourceError("invalid");
    const importProject = single(req,"importProject"), importBranch = single(req,"importBranch");
    if (importProject !== undefined || importBranch !== undefined) {
      if (!importProject || !/^[A-Za-z0-9_-]{1,100}$/.test(importProject) || !importBranch ||
        !/^[A-Za-z0-9._+@~/-]{1,250}$/.test(importBranch) || single(req,"accessKind") !== "installed")
        throw new GithubSourceError("invalid");
      if (scopedProject(importProject).id !== importProject) throw new GithubSourceError("refused");
    }
    const store = createGithubSourceStore(await platformDb());
    const requested = single(req, "repository");
    let location: { owner: string; repo: string };
    if (requested !== undefined) {
      const parts = requested.split("/");
      if (parts.length !== 2) throw new GithubSourceError("invalid");
      location = repository(parts[0], parts[1]);
    } else {
      const state = await store.getState(caller.workspaceId);
      if (!state || state.revoked) throw new GithubSourceError("refused");
      location = { owner: state.binding.owner, repo: state.binding.repo };
    }
    const accessKind = single(req, "accessKind");
    if (accessKind !== undefined && accessKind !== "public" && accessKind !== "installed") throw new GithubSourceError("invalid");
    const result = await inspector({
      workspaceId: caller.workspaceId, ...location, ref: single(req, "ref") ?? "HEAD", root: single(req, "root"), contextDir: single(req, "contextDir"), accessKind,
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(60_000)]),
    });
    if (importProject && importBranch) {
      await freshBrowserAdmin(req,caller,false);
      const project=scopedProject(importProject);
      if (project.id!==importProject || project.workspaceId!==caller.workspaceId || !result.viaBinding || !result.bindingId)
        throw new GithubSourceError("refused");
      return jsonResponse(await importInspectionResponse(result,{projectId:project.id,branch:importBranch,manifest:project.workingManifest}));
    }
    return jsonResponse(result);
  } catch (error) { return githubErrorResponse(error); }
});
