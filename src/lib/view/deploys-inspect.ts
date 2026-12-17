/**
 * Read-side model for #50. Snapshots, steps and audit records belong to the
 * selected deployment; the mutable draft is deliberately not an input.
 */
import { monthlyCostUsd, nodeMonthlyCostUsd } from "@/lib/cost/pricing";
import { diffManifests } from "@/lib/domain/graph";
import { emptyManifest, type AnyManifest, type AuditEvent, type Deployment, type DeploymentStep, type Revision, type StepStatus } from "@/lib/domain/types";
import { v1View } from "@/lib/resources/upgrade";
import type { ServiceMarkKind } from "./mark-kinds";
import { serviceKind } from "./service-kind";

export type ReleaseNodeState = "ready" | "failed" | "running" | "waiting" | "unrecorded";

export interface ReleaseNode {
  id: string;
  name: string;
  subtitle: string;
  mark: ServiceMarkKind;
  state: ReleaseNodeState;
  steps: DeploymentStep[];
}

export function matchingRevision(revision: Revision | undefined, projectId: string, id: string | undefined) {
  return revision && revision.id === id && revision.projectId === projectId ? revision : undefined;
}

const tier = (size: string) => size.charAt(0).toUpperCase() + size.slice(1);

export function nodeState(steps: readonly Pick<DeploymentStep, "status">[]): ReleaseNodeState {
  if (!steps.length) return "unrecorded";
  if (steps.some(s => s.status === "failed")) return "failed";
  if (steps.some(s => s.status === "running")) return "running";
  return steps.every(s => s.status === "done") ? "ready" : "waiting";
}

export const STEP_LABEL: Record<StepStatus, string> = {
  pending: "Waiting", running: "In progress", done: "Done", failed: "Failed", skipped: "Skipped",
};

export function inspectReleaseNodes(
  steps: readonly DeploymentStep[],
  target?: AnyManifest,
  previous?: AnyManifest
): { nodes: ReleaseNode[]; sharedSteps: DeploymentStep[] } {
  const groups = new Map<string, DeploymentStep[]>();
  const sharedSteps: DeploymentStep[] = [];
  for (const step of [...steps].sort((a, b) => a.seq - b.seq)) {
    if (!step.targetId) {
      sharedSteps.push(step);
      continue;
    }
    const group = groups.get(step.targetId);
    if (group) group.push(step);
    else groups.set(step.targetId, [step]);
  }

  const before = previous ? v1View(previous) : undefined;
  const after = target ? v1View(target) : undefined;
  const nodes: ReleaseNode[] = [];
  const seen = new Set<string>();
  for (const snapshot of [after, before]) {
    if (!snapshot) continue;
    for (const node of [...snapshot.services, ...snapshot.resources]) {
      // Previous-only nodes may be removal steps; don't imply untouched
      // previous services took part in this release.
      if (seen.has(node.id) || (snapshot === before && !groups.has(node.id))) continue;
      const kind = serviceKind(node, snapshot);
      const size = "config" in node && typeof node.config.storageGb === "number" &&
        Number.isFinite(node.config.storageGb) && node.config.storageGb > 0
        ? `${node.config.storageGb} GB` : tier(node.size);
      const recorded = groups.get(node.id) ?? [];
      nodes.push({
        id: node.id, name: node.name, subtitle: `${kind.technology ?? kind.label} · ${size}`,
        mark: kind.mark, state: nodeState(recorded), steps: recorded,
      });
      seen.add(node.id);
    }
  }
  // If the graph lacks a node (e.g. a route, native resource or unavailable
  // snapshot), retain its genuine per-target trace rather than guessing a name.
  for (const [id, recorded] of groups) {
    if (seen.has(id)) continue;
    nodes.push({ id, name: id, subtitle: "Recorded target", mark: "unknown", state: nodeState(recorded), steps: recorded });
  }
  return { nodes, sharedSteps };
}

export function recordedChangeCount(target: AnyManifest | undefined, previous: AnyManifest | undefined, hadPrevious: boolean) {
  if (!target || (hadPrevious && !previous)) return undefined;
  try { return diffManifests(previous ?? emptyManifest(), target).items.length; }
  catch { return undefined; }
}

interface ReleaseGitSource {
  repository: string;
  configuredRef: string;
  commit?: string;
}

/** Show a safe configured repository/ref, never turn a branch or context digest into a commit. */
export function releaseGitSources(manifest: AnyManifest | undefined): ReleaseGitSource[] {
  if (!manifest) return [];
  const refs = new Map<string, ReleaseGitSource>();
  for (const { source } of v1View(manifest).services) {
    if (source.type !== "git") continue;
    const repository = source.repo.trim().replace(/^https:\/\/github\.com\//i, "").replace(/\.git$/i, "");
    const configuredRef = source.ref?.trim();
    if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !configuredRef || !/^[\w./-]{1,200}$/.test(configuredRef)) continue;
    const commit = /^[\da-f]{40}(?:[\da-f]{24})?$/i.test(configuredRef) ? configuredRef : undefined;
    refs.set(repository + ":" + configuredRef, { repository, configuredRef, commit });
  }
  return [...refs.values()];
}

type DeploymentRef = Pick<Deployment, "id" | "projectId" | "environmentId">;
export function findDeploymentApprover(events: readonly AuditEvent[], deployment: DeploymentRef) {
  return findDeploymentApproval(events, deployment)?.actor;
}

export function findDeploymentApproval(events: readonly AuditEvent[], deployment: DeploymentRef) {
  return events.find(event => {
    const input = event.input;
    return event.projectId === deployment.projectId && event.environmentId === deployment.environmentId &&
      event.actionId === "deploy.approve" && event.result === "ok" &&
      typeof input === "object" && input !== null && "deploymentId" in input && input.deploymentId === deployment.id;
  });
}

/** Never price the lossy V1 projection of a V2 definition as if it were complete. */
export function flatSnapshotPrice(revision: AnyManifest | undefined) {
  if (revision?.version !== 1) return undefined;
  const nodes = [...revision.services, ...revision.resources, ...revision.routes];
  return {
    totalUsd: monthlyCostUsd(revision),
    perNode: Object.fromEntries(nodes.map(node => [node.id, nodeMonthlyCostUsd(revision, node.id)])),
    label: "Rough snapshot estimate, not provider-specific.",
  };
}
