"use client";
/**
 * Node ids a running deployment of the selected environment is touching right
 * now — the map pulses them (`.edge-live`, `live` on a node).
 *
 * Ported from the old deploy dock (`deploy/live-progress.tsx`, `DeploymentView`
 * → `onLiveTargets`): steps with `status === "running"` and a `targetId`, none
 * while a non-terminal deployment carries an `error` (it needs inspection, not
 * a pulse). Source: `useProjectData().deployments` (newest deployment per
 * environment, from /api/bootstrap) picks the deployment; its steps are read
 * from `GET /api/deployments/:id` → `{ deployment }`, polled every 1.5 s only
 * while that deployment is running. Empty array otherwise.
 */
import { useMemo } from "react";
import { useProjectData } from "@/components/shell/project-context";
import { useJson } from "@/lib/client/api";
import type { Deployment, DeploymentStatus } from "@/lib/domain/types";

/** Statuses during which a step can be touching a node. `awaiting_approval` touches nothing yet. */
export const RUNNING_STATUSES: readonly DeploymentStatus[] = ["planning", "applying", "verifying", "rolling_back"];

const TERMINAL: readonly DeploymentStatus[] = ["succeeded", "failed", "rolled_back", "cancelled"];

export const LIVE_POLL_MS = 1500;

export const isRunningDeployment = (d: Pick<Deployment, "status"> | undefined): boolean =>
  Boolean(d && RUNNING_STATUSES.includes(d.status));

/**
 * The running deployment of one environment: the environment's lease holder
 * (`activeDeploymentId`) when known, else the newest running one for it.
 */
export function runningDeploymentFor(
  deployments: readonly Deployment[],
  environmentId: string | undefined,
  activeDeploymentId?: string
): Deployment | undefined {
  if (!environmentId) return undefined;
  const mine = deployments.filter((d) => d.environmentId === environmentId && isRunningDeployment(d));
  return (
    (activeDeploymentId ? mine.find((d) => d.id === activeDeploymentId) : undefined) ??
    [...mine].sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]
  );
}

/** Node ids the deployment's running steps target, de-duplicated, in step order. */
export function liveTargetsOf(deployment: Pick<Deployment, "status" | "steps" | "error"> | undefined): string[] {
  if (!deployment || TERMINAL.includes(deployment.status)) return [];
  if (deployment.error) return []; // needs inspection — the dock stopped pulsing here too
  const ids: string[] = [];
  for (const s of [...deployment.steps].sort((a, b) => a.seq - b.seq))
    if (s.status === "running" && s.targetId && !ids.includes(s.targetId)) ids.push(s.targetId);
  return ids;
}

const NONE: string[] = [];

export function useLiveTargets(): string[] {
  const { deployments, selectedEnv } = useProjectData();
  const running = runningDeploymentFor(deployments, selectedEnv?.id, selectedEnv?.activeDeploymentId);
  const { data } = useJson<{ deployment: Deployment }>(
    running ? `/api/deployments/${encodeURIComponent(running.id)}` : null,
    LIVE_POLL_MS
  );
  const detail = data?.deployment && data.deployment.id === running?.id ? data.deployment : undefined;
  // Until the detail arrives the bootstrap record's own steps are the best answer.
  const source = running ? (detail ?? running) : undefined;
  const key = liveTargetsOf(source).join("\u0000");
  // Stable identity while the set is unchanged, so the map does not rebuild per poll.
  return useMemo(() => (key ? key.split("\u0000") : NONE), [key]);
}
