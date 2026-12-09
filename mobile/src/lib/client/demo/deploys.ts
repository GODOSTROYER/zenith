/**
 * Plan first, then execute. A plan is the real diff between what an
 * environment runs and what is wanted, priced from the estimate tables; an
 * execution snapshots a revision and hands a deployment to the engine (or
 * parks it for approval when the environment's policy says so).
 */
import type { Actor, Deployment, DeployPlan, Environment, Manifest, Project, Revision } from "@/lib/types";

import { ZenithError } from "../contract";
import { providerInfo } from "./catalog";
import { changesetRisk, diffManifests, EMPTY_MANIFEST, isStatefulKind, maxRisk, planSteps, tally } from "./diff";
import { createDeployment } from "./engine";
import { audit, db, deployedManifest, deploymentOf, nextId, nowIso, revisionsOf, roleBlock } from "./store";

const usd = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** How many changes the working copy holds that an environment does not run yet. */
export function pendingChanges(project: Project, env: Environment): number {
  return diffManifests(deployedManifest(env) ?? EMPTY_MANIFEST, project.workingManifest).items.length;
}

interface Block {
  reason: string;
  fix: string;
  status: number;
}

/** Why a deployment to this environment cannot start right now, and what to do about it. */
function deployBlock(env: Environment, from: Manifest | undefined, target: Manifest, what: string): Block | undefined {
  const role = roleBlock("editor", what);
  if (role) return { reason: role, fix: "Ask a workspace admin for the editor role, or switch to a workspace where you have it.", status: 403 };

  const active = env.activeDeploymentId ? db().deployments.find((d) => d.id === env.activeDeploymentId) : undefined;
  if (active?.status === "awaiting_approval")
    return { reason: `A deployment to ${env.name} is already waiting for approval.`, fix: "Decide it in Approvals, or cancel it, before starting another.", status: 409 };
  if (active) return { reason: `A deployment to ${env.name} is running right now.`, fix: "Wait for it to finish, or cancel it, then plan again.", status: 409 };

  const connection = db().connections.find((c) => c.id === env.connectionId);
  const provider = connection ? providerInfo(connection.provider) : undefined;
  if (provider && provider.availability !== "available")
    return {
      reason: `${provider.displayName} is a ${provider.availability === "preview" ? "Preview" : "Planned"} provider, so nothing deploys to it from here yet.`,
      fix: "Point the environment at a Sandbox connection to deploy now.",
      status: 409,
    };

  if (!env.policies.allowStatefulDeletion && from) {
    const doomed = from.resources.filter((r) => isStatefulKind(r.kind) && !target.resources.some((x) => x.id === r.id));
    if (doomed.length)
      return {
        reason: `${env.name} does not allow removing a resource that holds data, and this plan removes ${doomed.map((r) => r.name).join(", ")}.`,
        fix: "Keep the resource in the working copy, or have an admin allow stateful deletion for this environment.",
        status: 409,
      };
  }
  return undefined;
}

export function buildPlan(project: Project, env: Environment, target: Manifest, opts: { rollbackTo?: Revision } = {}): DeployPlan {
  const from = deployedManifest(env);
  const production = env.class === "production";
  const changeset = diffManifests(from ?? EMPTY_MANIFEST, target, { production });
  const changes = changeset.items.length > 0;

  const budget = env.policies.budgetUsdMonthly;
  if (changes && budget && changeset.projectedMonthlyUsd > budget)
    changeset.warnings.push(`This plan puts ${env.name} at ${usd(changeset.projectedMonthlyUsd)}/month, over its ${usd(budget)} budget (estimates). Resize something, or raise the budget for ${env.name}.`);
  if (changes && opts.rollbackTo) changeset.warnings.push(`Rollback restores the system definition of r${opts.rollbackTo.number}, not data written since.`);

  let risk = changesetRisk(changeset);
  if (changes && production) risk = maxRisk(risk, "medium");

  return {
    projectId: project.id,
    environmentId: env.id,
    fromRevisionId: env.deployedRevisionId,
    changeset,
    risk,
    approvalRequired: env.policies.approvalRequired,
    blockedReason: deployBlock(env, from, target, opts.rollbackTo ? "Rolling back" : "Deploying")?.reason,
    steps: changes ? planSteps(env, target, from).map(({ phase, title, targetId }) => ({ phase, title, targetId })) : [],
    simulated: true,
  };
}

/** Snapshot the working copy (if it moved) and start — or park — a deployment. */
export function deployWorkingCopy(project: Project, env: Environment, actor: Actor, message?: string): Deployment {
  const from = deployedManifest(env);
  const block = deployBlock(env, from, project.workingManifest, "Deploying");
  const scope = { projectId: project.id, environmentId: env.id };
  if (block) {
    audit({ actor, actionId: "deploy.apply", summary: block.reason, result: "denied", error: block.fix, input: { environmentId: env.id }, ...scope });
    throw new ZenithError(block.reason, block.status, block.fix);
  }
  const changeset = diffManifests(from ?? EMPTY_MANIFEST, project.workingManifest, { production: env.class === "production" });
  if (changeset.items.length === 0)
    throw new ZenithError(`${env.name} already runs this exact system.`, 409, "Change something in the working copy first — scale a service, for example — then plan the deploy again.");

  const summary = tally(changeset);
  const latest = revisionsOf(project.id)[0];
  let revision = latest;
  if (!revision || !same(revision.manifest, project.workingManifest)) {
    revision = {
      id: nextId("rev"),
      projectId: project.id,
      number: (latest?.number ?? 0) + 1,
      manifest: JSON.parse(JSON.stringify(project.workingManifest)) as Manifest,
      message: message?.trim() || `${summary} (${env.name})`,
      author: actor,
      createdAt: nowIso(),
      deployedTo: [],
    };
    db().revisions.push(revision);
  }

  const awaitingApproval = env.policies.approvalRequired;
  const dep = createDeployment({ id: nextId("dep"), env, revision, actor, changeSummary: summary, estCostDeltaUsd: changeset.totalCostDeltaUsd, awaitingApproval });
  audit({
    actor,
    actionId: "deploy.apply",
    summary: awaitingApproval ? `Revision ${revision.number} is waiting for approval on ${env.name} (${summary}).` : `Deploying revision ${revision.number} to ${env.name} (${summary}).`,
    input: { environmentId: env.id, deploymentId: dep.id },
    ...scope,
  });
  return dep;
}

/** Redeploy an earlier revision. The working copy is left alone. */
export function rollbackTo(project: Project, env: Environment, target: Revision, actor: Actor): Deployment {
  const scope = { projectId: project.id, environmentId: env.id };
  if (target.projectId !== env.projectId)
    throw new ZenithError(`Revision r${target.number} belongs to another project, so ${env.name} cannot be rolled back to it.`, 409, "Pick a revision from this project's history.");
  if (!env.deployedRevisionId)
    throw new ZenithError(`${env.name} cannot be rolled back: nothing has been deployed to it yet.`, 409, "Deploy the working copy first; rollback needs an earlier deployment to return to.");
  if (env.deployedRevisionId === target.id)
    throw new ZenithError(`${env.name} already runs r${target.number}.`, 409, "Pick an earlier revision from the history to roll back to.");

  const from = deployedManifest(env);
  const block = deployBlock(env, from, target.manifest, "Rolling back");
  if (block) {
    audit({ actor, actionId: "deploy.rollback", summary: block.reason, result: "denied", error: block.fix, input: { environmentId: env.id, revisionId: target.id }, ...scope });
    throw new ZenithError(block.reason, block.status, block.fix);
  }
  const changeset = diffManifests(from ?? EMPTY_MANIFEST, target.manifest, { production: env.class === "production" });
  const awaitingApproval = env.policies.approvalRequired;
  const dep = createDeployment({ id: nextId("dep"), env, revision: target, actor, changeSummary: `Roll back to r${target.number}`, estCostDeltaUsd: changeset.totalCostDeltaUsd, awaitingApproval });
  audit({
    actor,
    actionId: "deploy.rollback",
    summary: awaitingApproval ? `Rollback to revision ${target.number} is waiting for approval on ${env.name}.` : `Rolling ${env.name} back to revision ${target.number}.`,
    input: { environmentId: env.id, revisionId: target.id, deploymentId: dep.id },
    ...scope,
  });
  return dep;
}

/** What a finished deployment amounts to, in one sentence. */
export function deploymentOutcome(deploymentId: string): { ok: boolean; summary: string } {
  const d = deploymentOf(deploymentId);
  const urls = d.outputs.filter((o) => o.kind === "url").map((o) => o.value);
  switch (d.status) {
    case "succeeded":
      return { ok: true, summary: `Deployment succeeded — ${d.changeSummary}.${urls.length ? ` Live: ${urls.join(", ")} (simulated).` : ""}` };
    case "failed":
    case "rolled_back":
      return { ok: false, summary: `Deployment failed: ${d.error ?? d.steps.find((s) => s.status === "failed")?.error ?? "no provider detail was recorded"}. Open the deployment for the full step log, then fix the cause and deploy again.` };
    case "cancelled":
      return { ok: false, summary: "The deployment was cancelled before it finished." };
    case "awaiting_approval":
      return { ok: true, summary: `The deployment is waiting for approval (${d.changeSummary}). Nothing applies until an admin approves it.` };
    default:
      return { ok: false, summary: `Deployment is still ${d.status}. Follow it from the environment's deploy history.` };
  }
}
