"use client";
/**
 * One deployment, kept current: the `GET /api/deployments/:id` snapshot folded
 * with its SSE event log (`/api/deployments/:id/events`). The same approach as
 * the Deploys detail (`p/[slug]/deploys/deployment-detail.tsx`): a status event
 * only moves the deployment forward (`followsStatus`), a finished step never
 * goes back to running, and the stream's `done` refetches the final snapshot
 * (its `error`, `endedAt`). A finished deployment opens no stream at all.
 */
import { ApiError } from "@/lib/client/api";
import { useDeploymentRun,type DeploymentRunScope } from "@/components/deploy/run/use-deployment-run";
import { followsStatus } from "@/lib/domain/deployment-status";
import type { Deployment, DeploymentEvent, StepStatus } from "@/lib/domain/types";

/** The named SSE events that change what the first-deploy screen shows (logs are not shown there). */
export const DEPLOYMENT_STREAM_EVENTS = ["status", "step", "output"];

const FINISHED_STEP: ReadonlySet<StepStatus> = new Set(["done", "failed", "skipped"]);

/** Fold one stream event into the deployment. Pure, exported for tests. */
export function applyDeploymentEvent(prev: Deployment, type: string, raw: unknown): Deployment {
  const e = raw as DeploymentEvent;
  if (prev.guidedReviewHeld===true || !e || e.deploymentId !== prev.id) return prev;
  if (type === "status" && e.type === "status")
    return followsStatus(prev.status, e.status) && prev.status !== e.status ? { ...prev, status: e.status } : prev;
  if (type === "step" && e.type === "step")
    return {
      ...prev,
      steps: prev.steps.map((s) =>
        s.id === e.stepId && !(FINISHED_STEP.has(s.status) && !FINISHED_STEP.has(e.status))
          ? { ...s, status: e.status, error: e.error ?? s.error }
          : s
      ),
    };
  if (type === "output" && e.type === "output")
    return prev.outputs.some((o) => o.key === e.output.key) ? prev : { ...prev, outputs: [...prev.outputs, e.output] };
  return prev;
}

export interface DeploymentStream {
  deployment: Deployment | undefined;
  loading: boolean;
  error: ApiError | undefined;
  /** the SSE stream is delivering */
  streaming: boolean;
  refresh: () => void;
}

/** Use the same exact-run reader as the full detail page. It verifies the returned workspace,
 * project, environment and run before any stream; flagged holds never subscribe, poll or merge events. */
export function useDeploymentStream(deploymentId:string,scope?:DeploymentRunScope):DeploymentStream {
  const run=useDeploymentRun(deploymentId,scope),raw=run.error as {status?:unknown}|undefined;
  const status=raw&&typeof raw.status==='number'?raw.status:503;
  return {deployment:run.deployment??undefined,streaming:run.streamOpen,loading:run.loading,refresh:run.refresh,
    error:raw?new ApiError('The deployment record could not be verified.',status):undefined};
}
