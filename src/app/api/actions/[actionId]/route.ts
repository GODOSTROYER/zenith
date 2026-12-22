/**
 * The one mutation endpoint. UI, source view and Navigator all come through
 * here, so no surface can hold private state about the system.
 *
 * `idempotencyKey` is honest about its limits: retries are deduplicated per
 * workspace, actor and action for ten minutes, and only for an identical
 * request body — a different body under the same key is `idempotency_conflict`.
 * An outcome becomes replayable only once `route()`'s durable flush for its
 * request has succeeded, so `idempotency.replayed: true` in the response means
 * the change was committed; a retry that arrives before that is
 * `idempotency_in_flight`. The window is this server process only: a retry that
 * crosses a restart, or reaches another instance, runs the action a second
 * time — see `IDEM_WINDOW_NOTE`, which is what the response and the
 * malformed-body fix both quote.
 */
import { z } from "zod";
import { privateVariablePlan, variableEffect, VARIABLE_PLAN_BLOCKED } from "@/lib/view/draft-variable-plan";
import { isManifestConfigKey } from "@/lib/view/service-config-comparison";
import { isGithubRuntimeDraft } from "@/lib/view/import-runtime-admission";
import { actionRegistry, runAction, IDEM_WINDOW_NOTE } from "@/lib/actions/core";
import { ApiError, buildCtx, resolveActor, route } from "@/lib/server/context";
import { assertBrowserSession } from "@/app/api/platform/v1/_lib/browser";
import { BROKER_HTTP_STATUS, isBrokerError } from "@/lib/capabilities/errors";

export const dynamic = "force-dynamic";

const entryIdentity={serviceId:z.string().min(1).max(160),key:z.string().refine(isManifestConfigKey)};
const drawerInputs={
  "system.setEnvVar":z.object({...entryIdentity,value:z.string().nullable()}).strict(),
  "system.setSecret":z.object({...entryIdentity,secretValue:z.string().min(1).optional()}).strict(),
  "system.rotateSecret":z.object({...entryIdentity,secretValue:z.string().min(1)}).strict(),
  "system.removeSecret":z.object(entryIdentity).strict(),
};
const Body = z.object({
  input: z.unknown().optional(),
  presentation:z.literal("variable-review").optional(),
  expectedVariableEffect:z.string().max(2500).optional(),
  mode: z.enum(["plan", "execute"]).prefault("plan"),
  scope: z
    .object({ projectId: z.string().optional(), environmentId: z.string().optional() })
    .prefault({}),
  idempotencyKey: z.string().optional(),
});

export const POST = route<{ actionId: string }>(async (req, { actionId }) => {
  // These change what Zenith can reach. Even a linked human bearer cannot confirm.
  if (["connection.createRunner", "connection.rotate", "connection.promoteRotation", "connection.abortRotation"].includes(actionId)) {
    try { await assertBrowserSession(req); }
    catch (error) {
      if (isBrokerError(error)) throw new ApiError(error.message, BROKER_HTTP_STATUS[error.code], { fix: error.fix });
      throw error;
    }
  }
  if (!actionRegistry().has(actionId))
    throw new ApiError(`Unknown action "${actionId}".`, 404, {
      fix: "Use an action id from the catalog in docs/CONTRACTS.md; actions register when the server boots.",
    });

  const raw: unknown = await req.json().catch(() => null);
  const body = Body.safeParse(raw ?? {});
  if (!body.success)
    throw new ApiError(
      `Malformed request body: ${body.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}`,
      400,
      { fix: `POST JSON shaped like { "input": {…}, "mode": "plan" | "execute", "scope": { "projectId": "…" } }. ${IDEM_WINDOW_NOTE}` }
    );

  const { input, mode, scope, idempotencyKey } = body.data;
  const ctx = buildCtx(scope, await resolveActor(req));
  const run = () => runAction(actionId, ctx, input, { mode, idempotencyKey });
  // An authorized drawer may request the bounded projection. Do not return a
  // reference URI, shared reader list or actor through generic plan prose, an
  // exception, an execute receipt, or a replayed result.
  if(body.data.presentation==="variable-review"){
    if(!Object.hasOwn(drawerInputs,actionId)||!drawerInputs[actionId as keyof typeof drawerInputs].safeParse(input).success)
      throw new ApiError("Invalid variable review request.",400);
    try {
      if(mode==="execute"&&!body.data.expectedVariableEffect)throw new ApiError("Review the current configuration first.",409);
      const result=mode==="execute"
        ?await runAction(actionId,ctx,input,{mode,idempotencyKey,checkVariableEffect:plan=>variableEffect(plan,actionId,input as Record<string,unknown>)===body.data.expectedVariableEffect})
        :await run();
      if(result.plan){
        const source=result.plan;
        const display=privateVariablePlan(actionId,input as Record<string,unknown>,source);
        const v=source.variableReview;
        return {plan:{...display,risk:source.risk,costDeltaUsd:source.costDeltaUsd,requiredRole:source.requiredRole,
          requiresApproval:source.requiresApproval,variableViewPrepared:true,
          ...(v&&!display.blocked?{variableReview:{
            workspaceId:v.workspaceId,projectId:v.projectId,serviceId:v.serviceId,key:v.key,draftVersion:v.draftVersion,
            operation:v.operation,stored:v.stored,storedVersion:v.storedVersion,storedObservedAt:v.storedObservedAt,
            shared:v.shared===true,replacesLiteral:v.replacesLiteral===true,coveredWarnings:display.warnings.length}}:{})}};
      }
      return {result:{ok:result.result?.ok===true,summary:result.result?.ok===true?"Configuration change applied.":"The outcome could not be confirmed. Reload the draft and review it before trying again."}};
    } catch(error) {
      // Preserve actual status for retries/permissions without copying provider details.
      throw new ApiError(VARIABLE_PLAN_BLOCKED,error instanceof ApiError?error.status:400);
    }
  }
  if (isGithubRuntimeDraft(actionId,input)) {
    const {withGithubRuntimeDraft} = await import("@/lib/sources/github/admit-runtime-draft");
    return withGithubRuntimeDraft(req,scope.projectId,input,run);
  }
  return run();
});
