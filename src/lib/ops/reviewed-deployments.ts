/**
 * The platform operator's view of reviewed deployment reservations, their limits,
 * and the one way to close a reservation nobody can confirm.
 *
 * Releasing gives the environment back, so it is refused until the platform
 * operation can no longer act and Temporal has answered that no workflow is
 * running. It proves nothing about the cloud account: a released uncertain
 * deployment says so in its own record.
 */
import { z } from "zod";
import { bridgeDeps } from "@/lib/bridge/deps";
import {
  controlReviewedDeployment, readReviewedDeployments, REVIEWED_DEPLOYMENT_LIMIT_KEYS, reviewedReservation, setReviewedDeploymentLimits,
  type ReadFilter, type ReviewedDeploymentLimits, type ReviewedReservation,
} from "@/lib/db/pg/reviewed-deployment";
import { isPostgres } from "@/lib/db/store";
import { ApiError } from "@/lib/server/errors";
import { WORKFLOW_ID } from "@/lib/workflows/types";

export type WorkflowEvidence = "running" | "closed" | "absent" | "unreachable";
/** Asks Temporal, read-only, whether the workflow that was started for this operation still runs. Anything but a clear answer is `unreachable`. */
export async function readWorkflow(operationId: string, workspaceId: string): Promise<WorkflowEvidence> {
  try {
    const [{ workflowClient }, { platformDb }, startIntents] = await Promise.all([import("@/lib/workflows/client"), import("@/lib/controlplane/db"), import("@/lib/controlplane/db/repos/workflow-start-intents")]);
    // The retained start names its workflow: after a restore the id carries the recovery epoch. Only without one is it the plain id, and an unreadable one is no answer.
    const workflowId = (await startIntents.get(await platformDb(), workspaceId, operationId))?.binding.workflowId ?? WORKFLOW_ID(operationId);
    const client = await workflowClient();
    try {
      const { status } = await client.withDeadline(Date.now() + 10_000, () => client.workflow.getHandle(workflowId).describe());
      if (status.name === "RUNNING" || status.name === "PAUSED") return "running";
      return status.name === "UNKNOWN" || status.name === "UNSPECIFIED" ? "unreachable" : "closed";
    } catch (error) {
      return error instanceof Error && error.name === "WorkflowNotFoundError" ? "absent" : "unreachable";
    }
  } catch { return "unreachable"; }
}

const SETTLED = new Set(["succeeded", "failed", "cancelled", "denied", "rejected", "expired", "uncertain"]);
const id = z.string().regex(/^[A-Za-z0-9_.:-]{1,160}$/);
export const ReleaseBody = z.object({ workspaceId: id, deploymentId: id, note: z.string().trim().min(3).max(160) }).strict();
const limit = (maximum: number) => z.number().int().min(0).max(maximum).optional();
export const LimitsBody = z.object({
  max_workspaces: limit(10_000), max_running_environments: limit(10_000), max_running_environments_per_workspace: limit(10_000),
  max_active_deployments: limit(10_000), max_active_deployments_per_workspace: limit(10_000), max_builds: limit(10_000), max_builds_per_workspace: limit(10_000),
  hold_ttl_seconds: z.number().int().min(300).max(2_592_000).optional(), expectedVersion: z.number().int().min(1),
} satisfies Record<(typeof REVIEWED_DEPLOYMENT_LIMIT_KEYS)[number] | "expectedVersion", z.ZodType>).strict()
  .refine((body) => Object.keys(body).length > 1, "Name at least one limit.");

function requireStore(): void {
  if (!isPostgres()) throw new ApiError("Deployment reservations need the shared Postgres store.", 503);
}
const unreadable = (): never => { throw new ApiError("The reservation store did not confirm this request. Read the current state before trying again.", 503); };

export async function listReservations(filter: ReadFilter): Promise<{ limits: ReviewedDeploymentLimits; reservations: ReviewedReservation[] }> {
  requireStore();
  const { limits, reservations } = await readReviewedDeployments(filter).catch(unreadable);
  if (!limits) throw new ApiError("Deployment reservations are not installed.", 503, { fix: "Apply supabase/migrations/0034_reviewed_deployment_lifecycle.sql." });
  return { limits, reservations };
}

export async function changeLimits(change: z.infer<typeof LimitsBody>, operatorId: string): Promise<ReviewedDeploymentLimits> {
  requireStore();
  const result = await setReviewedDeploymentLimits({ ...change, actorId: operatorId }).catch(unreadable);
  if (result.outcome === "conflict") throw new ApiError("The limits changed since they were read.", 409, { fix: "Reload the current limits and retry with their version." });
  return result.limits;
}

const REFUSED: Record<string, string> = {
  in_progress: "This reservation is being worked on right now. Try again in two minutes.",
  not_uncertain: "This deployment is running, not uncertain. Follow or cancel it from the project instead.",
  note_required: "A note is required.",
};

export async function releaseReservation(input: z.infer<typeof ReleaseBody>, operatorId: string, workflow: (operationId: string, workspaceId: string) => Promise<WorkflowEvidence> = readWorkflow): Promise<ReviewedReservation> {
  requireStore();
  const row = await reviewedReservation(input.workspaceId, input.deploymentId).catch(unreadable);
  if (!row) throw new ApiError("This reservation was not found.", 404);
  if (row.endedAt) throw new ApiError(`This reservation already ended (${row.state}).`, 409);
  if (row.operationId && row.startAuthorized) {
    const op = await (await bridgeDeps().broker()).deps.store.getOperation(row.workspaceId, row.operationId).catch(unreadable);
    if (op && !SETTLED.has(op.status)) throw new ApiError(`The platform operation is still ${op.status}, so this deployment may yet act.`, 409,
      { fix: "Wait for the operation to end. One whose worker stopped is marked uncertain when its lease lapses, within a few minutes." });
    const evidence = await workflow(row.operationId, row.workspaceId);
    if (evidence === "unreachable") throw new ApiError("Temporal could not say whether this workflow is running, so nothing was released.", 503, { fix: "Restore the Temporal connection and try again." });
    if (evidence === "running") throw new ApiError("The deployment workflow is still running in Temporal, so nothing was released.", 409, { fix: "Cancel or terminate the workflow first, then release the reservation." });
  }
  const result = await controlReviewedDeployment({ workspaceId: row.workspaceId, deploymentId: row.deploymentId, actorId: operatorId }, { command: "operator_release", note: input.note }).catch(unreadable);
  if (result.outcome === "finished") throw new ApiError(`This reservation already ended (${result.state}).`, 409);
  if (result.outcome !== "released") throw new ApiError(REFUSED[result.reason ?? ""] ?? "This reservation could not be released.", 409);
  return (await reviewedReservation(row.workspaceId, row.deploymentId).catch(unreadable)) ?? unreadable();
}
