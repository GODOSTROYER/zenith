/**
 * Wire shapes of the Zenith server's API, and the adapters that turn them into
 * the mobile view models in `@/lib/types`.
 *
 * Where a web domain type exists the mobile type mirrors it field for field,
 * so most payloads pass straight through. What needs work is:
 *  - manifests, which may be V1 or V2 on the wire and are V1-shaped here;
 *  - the view models the server has no single payload for (health, log lines,
 *    deploy plans, approvals, secret references, cost estimates).
 *
 * Adapters only rearrange what the server said. Nothing here makes up a value:
 * when the server has no answer a field is left empty and documented as such.
 */
import { ZenithError } from "../contract";
import { costLines, monthlyCostUsd, v1View, type WireManifest } from "./domain";
import type {
  Actor,
  Approval,
  Bootstrap,
  Changeset,
  CostEstimate,
  DeployPlan,
  Deployment,
  DeploymentEvent,
  DeploymentPhase,
  DeploymentStatus,
  Environment,
  EnvironmentHealth,
  HealthState,
  LogLine,
  Manifest,
  NavigatorRun,
  Project,
  ProviderId,
  Revision,
  Risk,
  Role,
  SecretRef,
  SecurityFinding,
  ServiceHealth,
} from "@/lib/types";

/* ------------------------------- wire shapes ------------------------------- */

export interface WireProject extends Omit<Project, "workingManifest"> {
  workingManifest: WireManifest;
}

/** `GET /api/revisions/:id` — the only payload that carries a revision's manifest. */
export interface WireRevision extends Omit<Revision, "manifest"> {
  manifest: WireManifest;
}

/** A revision as list payloads carry it: metadata only. */
export type RevisionMeta = Pick<Revision, "id" | "number" | "message" | "author" | "createdAt"> & { deployedTo?: string[] };

/** `GET /api/bootstrap` */
export interface WireBootstrap extends Omit<Bootstrap, "projects"> {
  projects: WireProject[];
}

/** `GET /api/projects/:id` (see the server's `projects/[id]/payload.ts`) */
export interface WireProjectPayload {
  project: WireProject;
  manifestHash: string;
  environments: Environment[];
  revisions: RevisionMeta[];
  findings: SecurityFinding[];
  /** deployed → working copy, per environment id; only the `?env=` one when narrowed */
  changesets: Record<string, Changeset>;
  changesetsScopedTo?: string;
}

/** `POST /api/actions/:id` with `mode: "plan"` → `{ plan }` */
export interface WireActionPlan {
  summary: string;
  details: string[];
  costDeltaUsd: number;
  risk: Risk;
  warnings: string[];
  requiresApproval: boolean;
  /** set when execute would refuse this exact input: the reason and the fix */
  blocked?: string;
  requiredRole?: Role;
}

/** `POST /api/actions/:id` with `mode: "execute"` → `{ result }` */
export interface WireActionResult {
  ok: boolean;
  summary: string;
  data?: unknown;
  error?: string;
}

/** `POST /api/environments/:id/plan-steps` */
export interface WireStepPlan {
  /** why this provider cannot preview its steps — an answer, not an error */
  blocked?: string;
  phases?: { name: string; steps: { title: string; estMs: number }[] }[];
  simulated?: boolean;
  provider?: string;
}

/** `GET /api/health/:envId` */
export interface WireHealth {
  environmentId: string;
  simulated?: boolean;
  provider?: { id: string; displayName: string };
  services: Record<string, { status: "ok" | "degraded"; replicasReady: number; replicasDesired: number; latencyMs: number; reason?: string }>;
}

/** One `log` frame of `GET /api/logs/:envId/:serviceId` */
export interface WireLogLine {
  seq: number;
  ts: string;
  line: string;
  stream: "stdout" | "stderr";
  simulated?: boolean;
}

/** `GET /api/secrets` — metadata only; no route returns a value. */
export interface WireSecrets {
  configured: boolean;
  reason?: string;
  fix?: string;
  secrets: { ref: string; createdAt: string; updatedAt: string; version: number }[];
}

/** The web's `Deployment` carries who runs it; the mobile type does not need the rest. */
export type WireDeployment = Deployment & { executor?: "engine" | "workflow"; operationId?: string };

/* -------------------------------- manifests -------------------------------- */

export const toManifest = (wire: WireManifest | undefined): Manifest => v1View(wire);

export const toProject = (wire: WireProject): Project => ({ ...wire, workingManifest: toManifest(wire.workingManifest) });

export const toRevision = (wire: WireRevision): Revision => ({ ...wire, manifest: toManifest(wire.manifest) });

/** A list row plus the manifest fetched for it. `deployedTo` comes from the row: it moves, the manifest never does. */
export const hydrateRevision = (meta: RevisionMeta, wire: WireRevision): Revision => ({
  id: meta.id,
  projectId: wire.projectId,
  number: meta.number,
  manifest: toManifest(wire.manifest),
  message: meta.message,
  author: meta.author,
  createdAt: meta.createdAt,
  deployedTo: meta.deployedTo ?? [],
});

export function toBootstrap(wire: WireBootstrap): Bootstrap {
  return {
    workspace: wire.workspace,
    workspaces: wire.workspaces ?? [],
    projects: (wire.projects ?? []).map(toProject),
    environments: wire.environments ?? [],
    deployments: wire.deployments ?? [],
    connections: wire.connections ?? [],
    providers: wire.providers ?? [],
    catalog: wire.catalog ?? [],
    settings: { autonomy: wire.settings?.autonomy ?? "approve", alertChannels: wire.settings?.alertChannels ?? [] },
    user: wire.user ? { id: wire.user.id, name: wire.user.name, email: wire.user.email } : null,
    role: wire.role ?? null,
    auth: { configured: Boolean(wire.auth?.configured) },
    members: wire.members ?? [],
  };
}

/* --------------------------------- actions --------------------------------- */

/**
 * An action that ran and refused (`ok: false`, HTTP 200) is an error to the
 * caller: the summary is what happened, `error` is what to do about it.
 */
export function refusal(result: WireActionResult): ZenithError {
  const denied = result.error?.startsWith("role_denied:") || result.error === "autonomy_denied";
  const fix = result.error?.replace(/^role_denied:\s*/, "").replace(/^autonomy_denied$/, "Raise the Navigator's autonomy level, or run this yourself.");
  return new ZenithError(result.summary || "The action did not complete.", denied ? 403 : 422, fix ? fix.charAt(0).toUpperCase() + fix.slice(1) : undefined);
}

/** A string field of an action result's `data`, if it is there. */
export function dataString(result: WireActionResult, key: string): string | undefined {
  const data = result.data;
  if (typeof data !== "object" || data === null) return undefined;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === "string" && value ? value : undefined;
}

/* ---------------------------------- deploy --------------------------------- */

const PHASE_BY_NAME: Record<string, DeploymentPhase> = { prepare: "prepare", provision: "provision", release: "release", verify: "verify" };

/**
 * The provider's own step preview → the plan's ordered steps. The route does
 * not say which node a step concerns, so `targetId` is "" — the same value the
 * server uses for "the whole system".
 */
export function toPlanSteps(wire: WireStepPlan | undefined): DeployPlan["steps"] {
  const steps: DeployPlan["steps"] = [];
  for (const phase of wire?.phases ?? []) {
    const key = PHASE_BY_NAME[phase.name.toLowerCase()];
    if (!key) continue;
    for (const step of phase.steps) steps.push({ phase: key, title: step.title, targetId: "" });
  }
  return steps;
}

export function toDeployPlan(input: {
  projectId: string;
  environment: Environment;
  plan: WireActionPlan;
  changeset: Changeset;
  steps: DeployPlan["steps"];
  simulated: boolean;
}): DeployPlan {
  const { plan, changeset } = input;
  return {
    projectId: input.projectId,
    environmentId: input.environment.id,
    fromRevisionId: input.environment.deployedRevisionId,
    // The server's plan warnings are the changeset's own plus what only it can
    // know (budget, validation). One list, no duplicates.
    changeset: { ...changeset, warnings: [...new Set([...plan.warnings, ...changeset.warnings])] },
    risk: plan.risk,
    approvalRequired: plan.requiresApproval,
    blockedReason: plan.blocked,
    steps: input.steps,
    simulated: input.simulated,
  };
}

const TERMINAL: DeploymentStatus[] = ["succeeded", "failed", "rolled_back", "cancelled"];
export const isTerminalStatus = (status: DeploymentStatus): boolean => TERMINAL.includes(status);

/** Runtime check for one frame of the deployment event stream. */
export function asDeploymentEvent(value: unknown): DeploymentEvent | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const e = value as Partial<DeploymentEvent>;
  if (typeof e.type !== "string" || typeof e.deploymentId !== "string" || typeof e.seq !== "number" || typeof e.ts !== "string") return undefined;
  return ["status", "step", "log", "output"].includes(e.type) ? (value as DeploymentEvent) : undefined;
}

/**
 * What changed between two snapshots of a deployment, as events — the polling
 * fallback's stand-in for the stream. Each one restates a transition the
 * server recorded; `seq` comes from `nextSeq` because a snapshot has no log
 * position (callers pass negative numbers so these never collide with real ones).
 */
export function snapshotEvents(previous: Deployment | undefined, current: Deployment, nextSeq: () => number): DeploymentEvent[] {
  const events: DeploymentEvent[] = [];
  const base = (ts: string | undefined) => ({ ts: ts ?? new Date().toISOString(), deploymentId: current.id, seq: nextSeq() });
  if (previous?.status !== current.status)
    events.push({ ...base(isTerminalStatus(current.status) ? current.endedAt : (current.startedAt ?? current.createdAt)), type: "status", status: current.status });
  const before = new Map(previous?.steps.map((s) => [s.id, s.status]));
  for (const step of current.steps) {
    if ((before.get(step.id) ?? "pending") === step.status) continue;
    events.push({ ...base(step.endedAt ?? step.startedAt), type: "step", stepId: step.id, status: step.status, error: step.error });
  }
  const known = new Set(previous?.outputs.map((o) => o.key));
  for (const output of current.outputs) if (!known.has(output.key)) events.push({ ...base(current.endedAt), type: "output", output });
  return events;
}

/* ---------------------------------- observe -------------------------------- */

const HEALTH_RANK: Record<HealthState, number> = { healthy: 0, unknown: 1, not_deployed: 1, degraded: 2, down: 3 };

/**
 * `GET /api/health/:envId` → `EnvironmentHealth`. The route keys services by id
 * and carries no names, so names come from the deployed revision's manifest.
 * `simulated` is the server's own flag: today it is true for every provider,
 * because no adapter measures real health yet.
 */
export function toHealth(wire: WireHealth, environment: Environment, deployed: Manifest | undefined): EnvironmentHealth {
  const simulated = wire.simulated ?? true;
  const checkedAt = new Date().toISOString();
  if (!environment.deployedRevisionId) return { environmentId: environment.id, state: "not_deployed", checkedAt, services: [], simulated };

  const services: ServiceHealth[] = Object.entries(wire.services ?? {}).map(([serviceId, h]) => ({
    serviceId,
    name: deployed?.services.find((s) => s.id === serviceId)?.name ?? serviceId,
    state: h.status === "ok" ? "healthy" : h.replicasDesired > 0 && h.replicasReady === 0 ? "down" : "degraded",
    readyReplicas: h.replicasReady,
    desiredReplicas: h.replicasDesired,
    latencyMs: h.latencyMs,
    note: h.reason,
  }));
  const worst = services.reduce<HealthState>((acc, s) => (HEALTH_RANK[s.state] > HEALTH_RANK[acc] ? s.state : acc), "healthy");
  // Deployed, but the server reported no service: nothing to call healthy.
  return { environmentId: environment.id, state: services.length ? worst : "unknown", checkedAt, services, simulated };
}

const LOG_PREFIX = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z?\s+(DEBUG|INFO|WARN|WARNING|ERROR)\s+/;

/**
 * One generated log frame → `LogLine`. The simulator writes
 * `<timestamp> <LEVEL>  <message>`; the timestamp and level become fields and
 * the rest is the message. A line in any other shape is kept whole, with the
 * level taken from the stream it was written to.
 */
export function toLogLine(wire: WireLogLine, serviceId: string): LogLine {
  const match = LOG_PREFIX.exec(wire.line);
  const word = match?.[1];
  const level: LogLine["level"] = word === "DEBUG" ? "debug" : word === "INFO" ? "info" : word?.startsWith("WARN") ? "warn" : word === "ERROR" ? "error" : wire.stream === "stderr" ? "error" : "info";
  return { ts: wire.ts, level, serviceId, message: match ? wire.line.slice(match[0].length) : wire.line, simulated: wire.simulated ?? true };
}

export function asLogLine(value: unknown): WireLogLine | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const l = value as Partial<WireLogLine>;
  return typeof l.line === "string" && typeof l.ts === "string" ? (value as WireLogLine) : undefined;
}

/**
 * The estimate for what an environment runs. `history` is the same price table
 * applied to the revision that was live at each month's end (see `cost()`).
 * Nothing deployed means nothing running: zero, with no lines.
 */
export function toCostEstimate(environment: Environment, deployed: Manifest | undefined, history: CostEstimate["history"]): CostEstimate {
  return {
    environmentId: environment.id,
    monthlyUsd: deployed ? monthlyCostUsd(deployed) : 0,
    budgetUsdMonthly: environment.policies?.budgetUsdMonthly,
    lines: deployed ? costLines(deployed) : [],
    history,
  };
}

/* --------------------------------- security -------------------------------- */

/**
 * Secret references of one project. The server stores secrets per workspace
 * (`GET /api/secrets`) and a project uses them through `secretRef` on a
 * service's env vars, so this joins the two:
 *  - every reference the working manifest reads, with the services reading it;
 *  - plus references the store holds under this project's own prefix
 *    (`vault:<projectId>/…`) that nothing reads any more.
 * `updatedAt` is "" when Zenith's store has no record of the reference — it
 * lives in someone else's secret manager, or no value was stored yet.
 */
export function toSecretRefs(project: Project, store: WireSecrets): SecretRef[] {
  const held = new Map((store.secrets ?? []).map((row) => [row.ref, row]));
  const usedBy = new Map<string, string[]>();
  for (const service of project.workingManifest.services)
    for (const variable of service.env) {
      if (!variable.secretRef) continue;
      const users = usedBy.get(variable.secretRef) ?? [];
      if (!users.includes(service.name)) users.push(service.name);
      usedBy.set(variable.secretRef, users);
    }
  const own = `vault:${project.id}/`;
  for (const ref of held.keys()) if (ref.startsWith(own) && !usedBy.has(ref)) usedBy.set(ref, []);
  return [...usedBy.entries()]
    .map(([name, users]) => ({ name, projectId: project.id, usedBy: users, updatedAt: held.get(name)?.updatedAt ?? "" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/* --------------------------------- approvals ------------------------------- */

export const deploymentApprovalId = (deploymentId: string) => `deployment:${deploymentId}`;
export const navigatorApprovalId = (runId: string, stepId: string) => `navigator:${runId}:${stepId}`;

export type ApprovalRef = { kind: "deployment"; deploymentId: string } | { kind: "navigator_step"; runId: string; stepId: string };

export function parseApprovalId(approvalId: string): ApprovalRef | undefined {
  const [kind, first, ...rest] = approvalId.split(":");
  if (kind === "deployment" && first && rest.length === 0) return { kind: "deployment", deploymentId: first };
  if (kind === "navigator" && first && rest.length) return { kind: "navigator_step", runId: first, stepId: rest.join(":") };
  return undefined;
}

/** The actor the server records Navigator work under (`navigatorActor()` in `server/actor.ts`). */
const NAVIGATOR: Actor = { type: "navigator", id: "navigator", name: "Navigator" };

/**
 * Everything waiting on a human, from two real sources: deployments parked at
 * `awaiting_approval` (bootstrap carries the latest deployment per environment,
 * which is where a waiting one sits) and proposed Navigator steps that need
 * approval in runs that are waiting for it.
 */
export function toApprovals(boot: WireBootstrap, runs: NavigatorRun[]): Approval[] {
  const projects = new Map(boot.projects.map((p) => [p.id, p]));
  const environments = new Map(boot.environments.map((e) => [e.id, e]));
  // A deployment record has no risk of its own; the action that clears it does.
  const approveRisk = boot.catalog.find((entry) => entry.id === "deploy.approve")?.risk ?? "high";
  const approvals: Approval[] = [];

  for (const deployment of boot.deployments) {
    if (deployment.status !== "awaiting_approval") continue;
    const project = projects.get(deployment.projectId);
    const environment = environments.get(deployment.environmentId);
    approvals.push({
      id: deploymentApprovalId(deployment.id),
      kind: "deployment",
      projectId: deployment.projectId,
      environmentId: deployment.environmentId,
      title: `Deploy ${project?.name ?? "project"} to ${environment?.name ?? "its environment"}`,
      summary: deployment.changeSummary,
      risk: approveRisk,
      costDeltaUsd: deployment.estCostDeltaUsd,
      requestedBy: deployment.actor,
      requestedAt: deployment.createdAt,
      deploymentId: deployment.id,
    });
  }

  for (const run of runs) {
    if (run.status !== "awaiting_approval" || !projects.has(run.projectId)) continue;
    for (const step of run.steps) {
      if (!step.needsApproval || step.status !== "proposed") continue;
      const input = step.input as { environmentId?: unknown } | null | undefined;
      const environmentId = typeof input?.environmentId === "string" && environments.has(input.environmentId) ? input.environmentId : undefined;
      approvals.push({
        id: navigatorApprovalId(run.id, step.id),
        kind: "navigator_step",
        projectId: run.projectId,
        environmentId,
        title: step.title,
        summary: step.rationale,
        risk: step.risk,
        requestedBy: NAVIGATOR,
        requestedAt: run.createdAt,
        runId: run.id,
        stepId: step.id,
      });
    }
  }

  return approvals.sort((a, b) => (a.requestedAt < b.requestedAt ? 1 : -1));
}

/** Which provider an environment deploys through, from the bootstrap payload. */
export function providerOf(boot: WireBootstrap, environment: Environment): ProviderId | undefined {
  return boot.connections.find((c) => c.id === environment.connectionId)?.provider;
}
