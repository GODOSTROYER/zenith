/**
 * Which deployment status may follow which.
 *
 * The event log is append-only and a replayed or superseded writer can append
 * a status the deployment has already left (`verifying` after `succeeded`).
 * Readers that fold the log into "the current status" ask this first, so a
 * late event can never rewind a deployment.
 */
import type { Deployment, DeploymentStatus } from "./types";

const PHASE_ORDER: Record<DeploymentStatus, number> = {
  planning: 0,
  awaiting_approval: 1,
  applying: 2,
  verifying: 3,
  succeeded: 4,
  failed: 4,
  cancelled: 4,
  rolling_back: 5,
  rolled_back: 6,
};

/** True when `next` is a plausible successor of `current`. */
export function followsStatus(current: DeploymentStatus, next: DeploymentStatus): boolean {
  if (current === next) return true;
  // A rollback can hand the origin back to any earlier outcome (engine
  // `handBackOrigin`): succeeded, failed, cancelled, rolled_back.
  if (current === "rolling_back") return true;
  // A finished deployment only moves again when somebody rolls it back.
  if (current === "succeeded" || current === "failed") return next === "rolling_back";
  if (current === "cancelled" || current === "rolled_back") return false;
  return PHASE_ORDER[next] > PHASE_ORDER[current];
}

/** A reserved deployment that waits to start. Its status already says "planning", but nothing has run and it must not look busy. */
export const isHeldDeployment = (d: Pick<Deployment, "status" | "guidedReviewHeld">): boolean => !!d.guidedReviewHeld && d.status === "planning";
