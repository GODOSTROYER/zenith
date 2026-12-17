import { z } from "zod";
import { db } from "@/lib/db/store";
import { answerFromRecords, resolveGimbalScope } from "@/lib/navigator/ask";
import { planBlock } from "@/lib/navigator/shared";
import type { AskReply } from "@/lib/navigator/ask-types";
import { ApiError, readAutonomy, requireWorkspace, route } from "@/lib/server/context";
import { isSupabaseConfigured } from "@/lib/supabase/env";

import { readWaitlistJson, sameOrigin } from "@/lib/waitlist/http";

export const dynamic = "force-dynamic";
const id = z.string().min(1).max(128);
const Body = z.object({
  scope: z.object({
    workspaceId: id, projectId: id.optional(), environmentId: id.optional(),
    serviceId: id.optional(), deploymentId: id.optional(), alertId: id.optional(),
  }).strict(),
  prompt: z.string().trim().min(1).max(2000),
}).strict();

export const POST = route({ workspaceRole: "viewer" }, async (req, _params, grant): Promise<AskReply> => {
  sameOrigin(req);
  const parsed = Body.safeParse(await readWaitlistJson(req, 16384));
  if (!parsed.success) throw new ApiError("Give Gimbal a short question or a goal with a valid context.", 400);
  const workspace = requireWorkspace();
  const { scope, prompt } = parsed.data;
  const authorize = () => {
    const demo = grant.actor.id === "local" && !isSupabaseConfigured();
    if (!demo && !db().members.some(m => m.workspaceId === workspace.id && m.id === grant.actor.id))
      throw new ApiError("Your access to the selected workspace ended.", 403);
    return resolveGimbalScope(scope, workspace.id);
  };
  const bound = authorize();
  if (!bound) return { kind: "unavailable", reason: "Pick a project before asking Gimbal. It cannot read or act across projects." };
  const known = answerFromRecords(prompt, scope, bound);
  if (known) return known;
  const blocked = planBlock(readAutonomy());
  if (blocked) return { kind:"unavailable", reason:blocked };

  const { createRun } = await import("@/lib/navigator/run");
  const result = await createRun(bound.project.id, prompt, authorize, { environmentId: bound.environment?.id });
  return { kind: "run", ...result };
});
