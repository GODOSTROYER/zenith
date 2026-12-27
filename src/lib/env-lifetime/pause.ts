/** What may still start while an operator, or a spend alert, has paused dispatch. */
import type { MaintenanceMode } from "@/lib/ops/maintenance";

export type PausableStart = "deploy" | "rollback" | "destroy" | "dayTwo" | "remediation" | "runner_job" | "export";

/**
 * A pause stops new spend. Teardown and rollback to an already deployed revision end or restore it, so they still start;
 * otherwise a pause would trap the running resources it is meant to limit. Read-only maintenance still refuses everything,
 * because the control store itself may be unavailable. Every other check (approval, quota, billing) still applies.
 */
export function startsWhilePaused(mode: MaintenanceMode, kind: PausableStart): boolean {
  return mode === "off" || (mode === "dispatch_paused" && (kind === "destroy" || kind === "rollback"));
}
