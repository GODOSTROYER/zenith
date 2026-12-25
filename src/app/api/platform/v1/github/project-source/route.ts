import { z } from "zod";
import { platformDb } from "@/lib/controlplane/db/open";
import { requireProject } from "@/lib/actions/defs/_shared";
import { changeProjectRepository, getProjectRepository } from "@/lib/sources/github/project-source";
import { notFound } from "@/lib/capabilities/errors";
import { platformRoute, parseWith, readJson } from "../../_lib/http";
import { agentAdmin } from "../../_lib/coding-agent";
import { createGithubSourceStore } from "@/lib/sources/github/store";
import { GithubSourceError } from "@/lib/sources/github/types";
import { repositoryConflict } from "@/lib/view/setup-repository-rule";
import { safeFailure } from "../_lib/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
const Id = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
const Base = { projectId: Id, expectedVersion: z.number().int().min(0) };
const Body = z.union([
  z.object({ ...Base, detach: z.literal(true) }).strict(),
  z.object({ ...Base, bindingId: Id, ref: z.string().min(1).max(250).regex(/^[A-Za-z0-9._+@~/-]+$/),
    root: z.string().max(200).optional(), contextDir: z.string().max(200).optional(), detach: z.literal(false).optional() }).strict(),
]);

/** A project outside the caller's workspace answers like one that does not exist. */
function ownProject(ctx: Parameters<typeof requireProject>[0], projectId: string) {
  let found: ReturnType<typeof requireProject> | undefined;
  try { found = requireProject(ctx, projectId); } catch { throw notFound(); }
  if (found.id !== projectId) throw notFound();
  return found;
}

export const GET = platformRoute(async req => {
  const caller = await agentAdmin(req);
  const projectId = parseWith(Id, req.nextUrl.searchParams.get("projectId"));
  ownProject(caller.ctx, projectId);
  return { body: await getProjectRepository(await platformDb(), caller.agent.workspaceId, projectId) };
});
export const POST = platformRoute(async req => {
  const caller = await agentAdmin(req);
  const body = parseWith(Body, await readJson(req));
  const project = ownProject(caller.ctx, body.projectId);
  try {
    const handle = await platformDb();
    // One source repository per project: the draft's services and the attachment never point at two of them.
    const oneRepository = async (manifest: ReturnType<typeof requireProject>["workingManifest"]) => {
      if (!("bindingId" in body)) return;
      const state = await createGithubSourceStore(handle).getState(caller.agent.workspaceId, { bindingId: body.bindingId });
      const conflict = state && repositoryConflict(manifest, `${state.binding.owner}/${state.binding.repo}`);
      if (conflict) throw new GithubSourceError("conflict", conflict);
    };
    await oneRepository(project.workingManifest);
    const result = await changeProjectRepository(handle, caller.agent.workspaceId, caller.agent.userId, body, async () => {
      const current = await agentAdmin(req);
      if (current.agent.workspaceId !== caller.agent.workspaceId || current.agent.userId !== caller.agent.userId) throw notFound();
      await oneRepository(ownProject(current.ctx, body.projectId).workingManifest);
    });
    return { body: result };
  } catch (error) { return safeFailure(error); }
});
