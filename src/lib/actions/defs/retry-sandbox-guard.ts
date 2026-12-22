/**
 * The new immutable rerun is deliberately limited to the process-owned Sandbox.
 * The real-provider worker does not yet have a durable retry claim tying the
 * stopped deployment to a single new broker operation. A product-side check
 * alone is not a distributed lock.
 */
import { isPostgres, q } from "@/lib/db/store";
import type { ActionContext } from "@/lib/actions/core";
import type { Deployment, Environment } from "@/lib/domain/types";
import { isServerless } from "@/lib/serverless";

export function sandboxRetryRefusal(ctx: ActionContext, d: Deployment, env: Environment | undefined, stage: "retry" | "approve") {
  if (!env || env.id !== d.environmentId || env.projectId !== d.projectId ||
    (ctx.projectId && ctx.projectId !== d.projectId) || (ctx.environmentId && ctx.environmentId !== env.id))
    return "This deployment is not in the selected project and environment.";
  if (ctx.actor.type !== "user" || ctx.integration)
    return "An editor must review an immutable retry directly in Zenith.";
  const connection = q.connection(env.connectionId);
  if (d.guidedReviewHeld || isPostgres() || isServerless() || connection?.provider !== "sandbox" || connection.workspaceId !== ctx.workspaceId ||
    connection.status !== "healthy" || d.executor === "workflow" || d.operationId)
    return "Retrying the same revision is only available on a healthy, local Sandbox connection. For other providers, review the saved draft and use the normal deployment workflow.";
  if (stage === "retry" ? d.status !== "failed" && d.status !== "cancelled" : d.status !== "awaiting_approval")
    return stage === "retry" ? "Only a failed or cancelled deployment can be retried." : "This retry is no longer awaiting approval.";
  if (q.deploymentsOf(env.id)[0]?.id !== d.id)
    return "A newer deployment exists in this environment. Review its status before retrying.";
  if (env.activeDeploymentId)
    return "Another deployment holds this environment. Wait for it to settle and review again.";
  if (env.deployedRevisionId !== d.previousRevisionId)
    return "The live revision changed after this run. Review a new deployment instead of retrying it.";
  if (env.class === "production" && !env.policies.approvalRequired)
    return "Enable the production environment’s deployment approval policy before retrying.";
  return undefined;
}
