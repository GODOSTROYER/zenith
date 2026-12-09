/**
 * What the Overview says, derived from real state. Pure: no React, no hooks.
 *
 * Two questions, in this order: is everything fine, and does anything need me.
 * The answer to both comes from the bootstrap payload (latest deployment per
 * environment), the approvals queue and a health reading per deployed
 * environment — never from a guess. Until health has answered, there is no
 * sentence at all: the band does not claim "live" before it knows.
 */
import { plural, usd } from "@/lib/format";
import { latestDeployment } from "@/lib/selection";
import type { Approval, Bootstrap, CostEstimate, Deployment, Environment, EnvironmentHealth, Project, Role } from "@/lib/types";

/** Health and cost are read for at most this many deployed environments, production first. */
export const PROBE_LIMIT = 8;
/** Projects listed on the Overview; the Projects tab has the rest. */
export const PROJECT_ROWS = 6;
/** Approvals listed under "Needs you"; the approvals screen has the rest. */
export const APPROVAL_ROWS = 4;
/** Audit events under "Recent activity". */
export const ACTIVITY_ROWS = 8;

export interface Reading {
  environmentId: string;
  /** undefined while loading, and when the reading failed */
  health: EnvironmentHealth | undefined;
  /** the first health answer has not arrived yet */
  healthPending: boolean;
  cost: CostEstimate | undefined;
}

export interface Place {
  project: Project;
  environment: Environment;
}

export interface FailedNeed extends Place {
  kind: "failed";
  key: string;
  deployment: Deployment;
}
export interface HealthNeed extends Place {
  kind: "health";
  key: string;
  state: "down" | "degraded";
  health: EnvironmentHealth;
}
export interface ApprovalNeed {
  kind: "approval";
  key: string;
  approval: Approval;
  project: Project | undefined;
  environment: Environment | undefined;
}
/** A deployment paused for approval that the approvals queue did not list. */
export interface AwaitingNeed extends Place {
  kind: "awaiting";
  key: string;
  deployment: Deployment;
}
export type WaitingNeed = ApprovalNeed | AwaitingNeed;
export type Need = FailedNeed | HealthNeed | WaitingNeed;

export interface Motion extends Place {
  deployment: Deployment;
}

export interface Situation {
  failed: FailedNeed[];
  down: HealthNeed[];
  waiting: WaitingNeed[];
  degraded: HealthNeed[];
  moving: Motion[];
  /** environments that run a revision */
  deployed: number;
  /** probed environments whose health could not be read */
  unread: number;
  /** false until every probed environment has answered once */
  settled: boolean;
}

export type Standing = "moving" | "failed" | "awaiting" | "live" | "idle";

/** Where an environment stands by its latest deployment, in a word (colour is never the only carrier). */
export function standingOf(environment: Environment, latest: Deployment | undefined): { standing: Standing; word: string } {
  switch (latest?.status) {
    case "planning":
    case "applying":
    case "verifying":
      return { standing: "moving", word: "deploying" };
    case "rolling_back":
      return { standing: "moving", word: "rolling back" };
    case "failed":
      return { standing: "failed", word: "deploy failed" };
    case "awaiting_approval":
      return { standing: "awaiting", word: "awaiting approval" };
    default:
      return environment.deployedRevisionId ? { standing: "live", word: "live" } : { standing: "idle", word: "not deployed" };
  }
}

/** When a deployment last did something. */
export const deploymentTime = (deployment: Deployment) => deployment.endedAt ?? deployment.startedAt ?? deployment.createdAt;

/** Deployed environments worth a health and cost reading: production first, capped. */
export function probeTargets(boot: Bootstrap): Environment[] {
  const rank = { production: 0, staging: 1, sandbox: 2 } as const;
  return boot.environments
    .filter((environment) => !!environment.deployedRevisionId)
    .sort((a, b) => rank[a.class] - rank[b.class])
    .slice(0, PROBE_LIMIT);
}

/** Deployments that are moving right now, newest first. */
export function inMotion(boot: Bootstrap): Motion[] {
  const moving: Motion[] = [];
  for (const environment of boot.environments) {
    const project = boot.projects.find((p) => p.id === environment.projectId);
    const deployment = latestDeployment(boot, environment.id);
    if (project && deployment && standingOf(environment, deployment).standing === "moving") moving.push({ project, environment, deployment });
  }
  return moving.sort((a, b) => deploymentTime(b.deployment).localeCompare(deploymentTime(a.deployment)));
}

export function situationOf(boot: Bootstrap, approvals: Approval[], readings: Reading[]): Situation {
  const projects = new Map(boot.projects.map((project) => [project.id, project]));
  const environments = new Map(boot.environments.map((environment) => [environment.id, environment]));

  const failed: FailedNeed[] = [];
  const awaiting: AwaitingNeed[] = [];
  for (const environment of boot.environments) {
    const project = projects.get(environment.projectId);
    const deployment = latestDeployment(boot, environment.id);
    if (!project || !deployment) continue;
    if (deployment.status === "failed") failed.push({ kind: "failed", key: `failed:${deployment.id}`, project, environment, deployment });
    else if (deployment.status === "awaiting_approval" && !approvals.some((approval) => approval.deploymentId === deployment.id))
      awaiting.push({ kind: "awaiting", key: `awaiting:${deployment.id}`, project, environment, deployment });
  }
  failed.sort((a, b) => deploymentTime(b.deployment).localeCompare(deploymentTime(a.deployment)));

  const down: HealthNeed[] = [];
  const degraded: HealthNeed[] = [];
  let unread = 0;
  for (const reading of readings) {
    const health = reading.health;
    if (!health || health.state === "unknown") {
      if (!reading.healthPending) unread += 1;
      continue;
    }
    if (health.state !== "down" && health.state !== "degraded") continue;
    const environment = environments.get(reading.environmentId);
    const project = environment ? projects.get(environment.projectId) : undefined;
    if (!environment || !project) continue;
    (health.state === "down" ? down : degraded).push({ kind: "health", key: `health:${environment.id}`, state: health.state, health, project, environment });
  }

  const queued: ApprovalNeed[] = approvals.map((approval) => ({
    kind: "approval",
    key: `approval:${approval.id}`,
    approval,
    project: projects.get(approval.projectId),
    environment: approval.environmentId ? environments.get(approval.environmentId) : undefined,
  }));

  return {
    failed,
    down,
    waiting: [...queued, ...awaiting],
    degraded,
    moving: inMotion(boot),
    deployed: boot.environments.filter((environment) => !!environment.deployedRevisionId).length,
    unread,
    settled: readings.every((reading) => !reading.healthPending),
  };
}

/** Everything that needs a person, most urgent first — the same order the sentence uses. */
export const needsOf = (s: Situation): Need[] => [...s.failed, ...s.down, ...s.waiting, ...s.degraded];

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The services of an environment that are in trouble, worst first. */
export function troubledServices(health: EnvironmentHealth) {
  const down = health.services.filter((service) => service.state === "down");
  const degraded = health.services.filter((service) => service.state === "degraded");
  return [...down, ...degraded];
}

function healthSentence(need: HealthNeed): string {
  const troubled = troubledServices(need.health);
  const service = troubled.length === 1 ? troubled[0] : undefined;
  if (service) return `${capitalize(need.environment.name)} ${service.name} is ${service.state === "down" ? "down" : "degraded"}.`;
  return `${need.project.name} ${need.environment.name} is ${need.state}.`;
}

/** Viewers read approvals; they do not own them. */
export const canDecide = (role: Role | null) => role !== "viewer";

/**
 * The one sentence. Priority: failed deploy or down → approvals waiting →
 * degraded → deploying now → all live → nothing deployed yet. `null` while
 * health is still being read.
 */
export function statusSentence(s: Situation, role: Role | null): string | null {
  if (!s.settled) return null;

  const broken = s.failed.length + s.down.length;
  if (broken === 1) {
    const failure = s.failed[0];
    if (failure) return `${failure.project.name} failed to deploy to ${failure.environment.name}.`;
    return healthSentence(s.down[0]);
  }
  if (broken > 1) {
    const deploys = `${plural(s.failed.length, "deploy")} failed`;
    const environments = `${plural(s.down.length, "environment")} ${s.down.length === 1 ? "is" : "are"} down`;
    if (s.down.length === 0) return `${deploys}.`;
    if (s.failed.length === 0) return `${environments}.`;
    return `${deploys} and ${environments}.`;
  }

  if (s.waiting.length > 0) {
    const approval = canDecide(role) ? "your approval" : "approval";
    const deploysOnly = s.waiting.every((need) => need.kind === "awaiting" || need.approval.kind === "deployment");
    if (s.waiting.length === 1) return `1 ${deploysOnly ? "deploy" : "Navigator step"} is waiting for ${approval}.`;
    return `${s.waiting.length} ${deploysOnly ? "deploys" : "changes"} are waiting for ${approval}.`;
  }

  if (s.degraded.length === 1) return healthSentence(s.degraded[0]);
  if (s.degraded.length > 1) return `${s.degraded.length} environments are degraded.`;

  if (s.moving.length === 1) {
    const { project, environment, deployment } = s.moving[0];
    return deployment.status === "rolling_back" ? `${project.name} is rolling back ${environment.name}.` : `${project.name} is deploying to ${environment.name}.`;
  }
  if (s.moving.length > 1) return `${s.moving.length} deploys are in motion.`;

  if (s.deployed === 0) return "Nothing is deployed yet.";
  if (s.unread > 0) return "Deployed, but health is not reporting.";
  return "Everything is live.";
}

/**
 * The quiet line under the sentence. The cost figure is an estimate and says
 * so; it is left out rather than shown partial when a reading is missing.
 */
export function factsOf(boot: Bootstrap, readings: Reading[], demo: boolean): string[] {
  const facts = [plural(boot.projects.length, "project")];

  const total = boot.environments.length;
  const deployed = boot.environments.filter((environment) => !!environment.deployedRevisionId).length;
  if (total > 0) facts.push(deployed === 0 || deployed === total ? plural(total, "environment") : `${plural(total, "environment")}, ${deployed} deployed`);

  const costs = readings.map((reading) => reading.cost?.monthlyUsd);
  if (deployed > 0 && readings.length === deployed && costs.every((cost) => cost !== undefined)) {
    const monthly = costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0);
    facts.push(`est. ${usd(monthly)}/mo`);
  }

  // The demo workspace says "simulated" in its own banner, right under the band.
  const read = readings.flatMap((reading) => (reading.health ? [reading.health] : []));
  if (!demo && read.length > 0 && read.some((health) => health.simulated)) facts.push(read.every((health) => health.simulated) ? "simulated health" : "partly simulated health");

  return facts;
}

/** Projects in the order an on-call reader wants them: trouble, then decisions, then motion, then most recently deployed. */
export function rankProjects(boot: Bootstrap): Project[] {
  const weight: Record<Standing, number> = { failed: 0, awaiting: 1, moving: 2, live: 3, idle: 3 };
  const scored = boot.projects.map((project) => {
    let rank = 3;
    let last = "";
    for (const environment of boot.environments) {
      if (environment.projectId !== project.id) continue;
      const deployment = latestDeployment(boot, environment.id);
      rank = Math.min(rank, weight[standingOf(environment, deployment).standing]);
      if (deployment && deploymentTime(deployment) > last) last = deploymentTime(deployment);
    }
    return { project, rank, last };
  });
  return scored.sort((a, b) => a.rank - b.rank || b.last.localeCompare(a.last) || a.project.name.localeCompare(b.project.name)).map((entry) => entry.project);
}

/** "Checkout, production" — a place, for a screen reader. */
export const placeLabel = (project: Project | undefined, environment: Environment | undefined) => [project?.name ?? "Workspace", environment?.name].filter(Boolean).join(", ");

/** Why a deployment failed, in the words the server gave. */
export function failureReason(deployment: Deployment): string {
  const step = deployment.steps.find((candidate) => candidate.status === "failed");
  return deployment.error ?? step?.error ?? (step ? `Failed at “${step.title}”.` : deployment.changeSummary);
}

/** What is wrong with an environment's health, in one line. */
export function healthDetail(need: HealthNeed): string {
  const troubled = troubledServices(need.health);
  if (troubled.length === 0) return `Reported ${need.state} at the last check.`;
  if (troubled.length > 1) return `${troubled.length} services are affected: ${troubled.map((service) => service.name).join(", ")}.`;
  const service = troubled[0];
  const replicas = `${service.readyReplicas} of ${service.desiredReplicas} replicas ready`;
  return service.note ? `${service.name}: ${service.note}` : `${service.name} is ${service.state === "down" ? "down" : "degraded"} · ${replicas}.`;
}
