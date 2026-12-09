/**
 * Words and small derivations for the deployment screen, in one place so the
 * live view and the record describe a deployment the same way.
 * Voice: a calm staff engineer. Says what is happening and why, never more.
 */
import type { Deployment, DeploymentPhase, DeploymentStep } from "@/lib/types";

const PHASE_LINE: Record<DeploymentPhase, string> = {
  prepare: "Preparing. The manifest is validated and images are built before anything is provisioned.",
  provision: "Provisioning resources. Stateful resources are created before the services that bind to them.",
  release: "Releasing. New replicas start and pass their health checks before traffic moves to them.",
  verify: "Verifying. Routes and health checks are read back to confirm that what was applied is what runs.",
};

/** The step doing work right now, if any. */
export const runningStep = (steps: DeploymentStep[]) => steps.find((step) => step.status === "running");

/** One calm sentence for where a moving deployment is. */
export function phaseLine(deployment: Deployment, simulated: boolean): string {
  if (deployment.status === "planning") return "Planning. Working out what has to change before anything is touched.";
  if (deployment.status === "rolling_back") return "Rolling back. The environment is returning to the revision it ran before.";
  if (deployment.status === "verifying" && simulated) return "Verifying. The sandbox provider is running its simulated checks.";
  const current = runningStep(deployment.steps);
  if (current) return PHASE_LINE[current.phase];
  return deployment.status === "verifying" ? PHASE_LINE.verify : "Applying the plan, one step at a time.";
}

/** Steps that will not run again: done or skipped. */
export const settledCount = (steps: DeploymentStep[]) => steps.filter((step) => step.status === "done" || step.status === "skipped").length;
/** Steps that finished and stayed applied. */
export const appliedCount = (steps: DeploymentStep[]) => steps.filter((step) => step.status === "done").length;

/** Log filter values that are not a step id. */
export const LOG_LIVE = "live";
export const LOG_ALL = "all";

/**
 * What the log view shows: the person's choice while it still makes sense,
 * otherwise Live (the step doing work) while the deployment moves and All
 * once it is a record.
 */
export function resolveLogFilter(choice: string | null, steps: DeploymentStep[], moving: boolean): string {
  if (choice !== null && (choice === LOG_ALL || (choice === LOG_LIVE && moving) || steps.some((step) => step.id === choice))) return choice;
  return moving ? LOG_LIVE : LOG_ALL;
}
