/**
 * DemoClient — the bundled sample workspace behind the `ZenithClient` seam.
 *
 * An in-memory store (`store.ts`, seeded by `seed.ts`) plus a small simulated
 * engine (`engine.ts`) and Navigator (`navigator.ts`). Pure TypeScript: no
 * React, no native modules, no network. Every read is a deep copy returned
 * after a short, realistic wait, so screens exercise their loading states and
 * can never mutate the store by accident. Every write appends an audit event,
 * and every failure is a `ZenithError` that names its fix.
 */
import type {
  AlertEvent,
  AlertRule,
  Approval,
  AuditEvent,
  AutonomyLevel,
  Blueprint,
  Bootstrap,
  CostEstimate,
  DeployPlan,
  Deployment,
  DeploymentEvent,
  Environment,
  EnvironmentHealth,
  LogLine,
  Manifest,
  MetricRange,
  MetricSeries,
  NavigatorRun,
  Project,
  ProjectDetail,
  Revision,
  RevisionDetail,
  Risk,
  SecretRef,
  SecurityFinding,
  ServiceSize,
} from "@/lib/types";

import { ZenithError, type AuditScope, type ServicePatch, type ZenithClient } from "../contract";
import { ACTION_CATALOG, blueprintCatalog, blueprintManifest, blueprintName, providerInfo, PROVIDERS } from "./catalog";
import { changesetRisk, diffManifests, EMPTY_MANIFEST, maxRisk } from "./diff";
import { buildPlan, deployWorkingCopy, pendingChanges, rollbackTo } from "./deploys";
import { cancel as cancelDeploymentRun, start as startDeployment, subscribe } from "./engine";
import { approveStep, cancelRun, startRun, stepCostDelta } from "./navigator";
import { environmentCost, environmentHealth, environmentMetrics, serviceLogs } from "./observe";
import { monthlyCostUsd, round2 } from "./pricing";
import { IDS } from "./seed";
import {
  activeWorkspace,
  audit,
  clone,
  connectionOf,
  currentActor,
  currentRole,
  db,
  deploymentOf,
  deploymentsOf,
  environmentOf,
  latency,
  NAVIGATOR,
  nextId,
  nowIso,
  projectOf,
  requireRole,
  revisionOf,
  revisionsOf,
  runOf,
  sleep,
} from "./store";

const SIZES: ServiceSize[] = ["nano", "small", "standard", "performance"];
const LEVELS: AutonomyLevel[] = ["observe", "plan", "approve", "bounded", "autonomous"];
const AUTONOMY_MEANING: Record<AutonomyLevel, string> = {
  observe: "Explains and suggests. Never plans, never executes.",
  plan: "Prepares plans you can read and run yourself. Never executes.",
  approve: "Executes each step, but only after you approve it.",
  bounded: "Executes low-risk steps automatically, asks for the rest.",
  autonomous: "Executes its whole plan inside your policies and budgets.",
};
const SEVERITY: Record<Risk, number> = { high: 0, medium: 1, low: 2 };

const usd = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const costDelta = (n: number): string => (Math.abs(n) < 0.005 ? "no cost change" : `${n > 0 ? "+" : "−"}${usd(Math.abs(n))}/mo, estimate`);
const newestFirst = <T extends { createdAt: string }>(items: T[]): T[] => [...items].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

const slugify = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

/** The environment, checked to belong to the project the caller named. */
function environmentIn(projectId: string, environmentId: string): { project: Project; env: Environment } {
  const project = projectOf(projectId);
  const env = environmentOf(environmentId);
  if (env.projectId !== project.id) throw new ZenithError(`Environment "${env.name}" does not belong to ${project.name}.`, 404, "Open the project and pick one of its own environments.");
  return { project, env };
}

/* -------------------------------- approvals -------------------------------- */

interface PendingApproval {
  approval: Approval;
  decide(decision: "approve" | "reject", note?: string): void;
}

function pendingApprovals(): PendingApproval[] {
  const s = db();
  const out: PendingApproval[] = [];

  for (const dep of s.deployments) {
    if (dep.status !== "awaiting_approval") continue;
    const env = s.environments.find((e) => e.id === dep.environmentId);
    const project = s.projects.find((p) => p.id === dep.projectId);
    const revision = s.revisions.find((r) => r.id === dep.revisionId);
    if (!env || !project || !revision) continue;
    const previous = s.revisions.find((r) => r.id === dep.previousRevisionId);
    const production = env.class === "production";
    const changeset = diffManifests(previous?.manifest ?? EMPTY_MANIFEST, revision.manifest, { production });
    const rollback = dep.changeSummary.startsWith("Roll back");
    out.push({
      approval: {
        id: `apr_${dep.id}`,
        kind: "deployment",
        projectId: project.id,
        environmentId: env.id,
        title: rollback ? `Roll ${env.name} back to r${revision.number}` : `Deploy r${revision.number} to ${env.name}`,
        summary: rollback
          ? `${project.name}: returns ${env.name} to r${revision.number} — “${revision.message}”. Rollback restores the system definition, not data written since.`
          : `${project.name}: ${dep.changeSummary} — “${revision.message}”.`,
        risk: production ? maxRisk(changesetRisk(changeset), "medium") : changesetRisk(changeset),
        costDeltaUsd: dep.estCostDeltaUsd,
        requestedBy: dep.actor,
        requestedAt: dep.createdAt,
        deploymentId: dep.id,
      },
      decide(decision, note) {
        requireRole("admin", decision === "approve" ? "Approving a deployment" : "Rejecting a deployment", "deploy.approve", { projectId: project.id, environmentId: env.id });
        if (decision === "reject") return cancelDeploymentRun(dep.id, "rejected", note);
        const self = dep.actor.type === "user" && dep.actor.id === s.user.id;
        audit({
          actionId: "deploy.approve",
          summary: `Approved${self ? " — self-approved (sole admin)" : ""}${note ? ` (“${note}”)` : ""}. Applying ${dep.changeSummary}.`,
          projectId: project.id,
          environmentId: env.id,
          input: { deploymentId: dep.id },
        });
        startDeployment(dep.id);
      },
    });
  }

  for (const run of s.runs) {
    if (run.status !== "awaiting_approval") continue;
    const step = run.steps.find((x) => x.status === "proposed" && x.needsApproval);
    if (!step) continue;
    const input = (step.input ?? {}) as { environmentId?: unknown };
    out.push({
      approval: {
        id: `apr_${step.id}`,
        kind: "navigator_step",
        projectId: run.projectId,
        environmentId: typeof input.environmentId === "string" ? input.environmentId : undefined,
        title: step.title,
        summary: `For “${run.goal}”: ${step.rationale}`,
        risk: step.risk,
        costDeltaUsd: stepCostDelta(run, step),
        requestedBy: s.runRequesters[run.id] ?? NAVIGATOR,
        requestedAt: run.createdAt,
        runId: run.id,
        stepId: step.id,
      },
      decide(decision, note) {
        if (decision === "approve") return void approveStep(run.id, step.id);
        requireRole("editor", "Rejecting a Navigator step", "navigator.cancel", { projectId: run.projectId });
        cancelRun(run.id, "rejected", note);
      },
    });
  }

  return out.sort((a, b) => (a.approval.requestedAt < b.approval.requestedAt ? 1 : -1));
}

/* ---------------------------------- client --------------------------------- */

function build(): ZenithClient {
  db(); // seed now, so every timestamp is relative to the moment the demo opened

  return {
    mode: "demo",
    origin: "Demo workspace",

    async bootstrap(): Promise<Bootstrap> {
      await latency();
      const s = db();
      const { workspace, role } = activeWorkspace();
      return clone({
        workspace,
        workspaces: s.workspaces.map((w) => ({ id: w.workspace.id, name: w.workspace.name, slug: w.workspace.slug, role: w.role })),
        projects: newestFirst(s.projects).reverse(),
        environments: s.environments,
        deployments: s.environments.map((e) => deploymentsOf(e.id)[0]).filter((d): d is Deployment => !!d),
        connections: s.connections,
        providers: PROVIDERS,
        catalog: ACTION_CATALOG,
        settings: { autonomy: s.autonomy, alertChannels: s.alertChannels },
        user: s.user,
        role,
        auth: { configured: false },
        members: s.members,
      });
    },

    async selectWorkspace(workspaceId: string): Promise<void> {
      await latency();
      const s = db();
      if (!s.workspaces.some((w) => w.workspace.id === workspaceId)) throw new ZenithError(`Workspace "${workspaceId}" was not found.`, 404, "Pick one of the workspaces in the switcher.");
      s.activeWorkspaceId = workspaceId;
    },

    /* -------------------------------- projects ------------------------------- */

    async project(projectId: string): Promise<ProjectDetail> {
      await latency();
      const project = projectOf(projectId);
      const environments = db().environments.filter((e) => e.projectId === project.id);
      return clone({
        project,
        environments,
        revisions: revisionsOf(project.id),
        pendingChanges: Object.fromEntries(environments.map((e) => [e.id, pendingChanges(project, e)])),
      });
    },

    async blueprints(): Promise<Blueprint[]> {
      await latency();
      return blueprintCatalog();
    },

    async createProject(input: { name: string; blueprintId?: string }): Promise<Project> {
      await latency();
      requireRole("editor", "Creating a project", "project.create");
      const s = db();
      const name = input.name.trim();
      const slug = slugify(name);
      if (!slug) throw new ZenithError("A project needs a name with at least one letter or number.", 400, "Type a name such as “billing-api”.");
      if (s.projects.some((p) => p.slug === slug)) throw new ZenithError(`This workspace already has a project called "${slug}".`, 409, "Pick a different name; project names are unique within a workspace.");
      let manifest: Manifest = clone(EMPTY_MANIFEST);
      if (input.blueprintId) {
        const fromBlueprint = blueprintManifest(input.blueprintId, slug);
        if (!fromBlueprint) throw new ZenithError(`Blueprint "${input.blueprintId}" was not found.`, 404, "Pick a blueprint from the list, or start blank.");
        manifest = fromBlueprint;
      }
      const project: Project = {
        id: nextId("prj"),
        workspaceId: IDS.workspace,
        name,
        slug,
        workingManifest: manifest,
        createdAt: nowIso(),
        origin: input.blueprintId ? { type: "blueprint", blueprint: input.blueprintId } : { type: "blank" },
      };
      const env: Environment = {
        id: nextId("env"),
        projectId: project.id,
        name: "sandbox",
        class: "sandbox",
        connectionId: IDS.sandboxConnection,
        region: "sim-a",
        policies: { approvalRequired: false, allowStatefulDeletion: true },
        baseDomain: `sandbox.${slug}.zenith.app`,
        createdAt: project.createdAt,
      };
      s.projects.push(project);
      s.environments.push(env);
      audit({ actionId: "project.create", summary: `Created project "${name}".`, projectId: project.id, input: { name } });
      if (input.blueprintId)
        audit({
          actionId: "project.applyBlueprint",
          summary: `Started ${name} from the ${blueprintName(input.blueprintId)} blueprint: ${manifest.services.length} service(s), ${manifest.resources.length} resource(s), estimated at ${usd(monthlyCostUsd(manifest))}/mo.`,
          projectId: project.id,
          input: { blueprintId: input.blueprintId },
        });
      audit({ actionId: "env.create", summary: 'Created the "sandbox" environment on Zenith Sandbox. Nothing is deployed yet.', projectId: project.id, environmentId: env.id, input: { name: "sandbox" } });
      return clone(project);
    },

    async updateService(projectId: string, serviceId: string, patch: ServicePatch): Promise<Project> {
      await latency();
      const project = projectOf(projectId);
      requireRole("editor", "Changing a service", "ops.scaleService", { projectId: project.id });
      const service = project.workingManifest.services.find((x) => x.id === serviceId);
      if (!service) throw new ZenithError(`${project.name} has no service "${serviceId}".`, 404, "Open the system map and pick a service that exists in the working copy.");
      if (patch.replicas !== undefined && (!Number.isInteger(patch.replicas) || patch.replicas < 0 || patch.replicas > 20))
        throw new ZenithError("Replicas must be a whole number from 0 to 20.", 400, "Pick a replica count in that range.");
      if (patch.size !== undefined && !SIZES.includes(patch.size)) throw new ZenithError(`"${String(patch.size)}" is not a size.`, 400, `Pick one of ${SIZES.join(", ")}.`);

      const before = monthlyCostUsd(project.workingManifest);
      const was = `${service.replicas} × ${service.size}`;
      if (patch.replicas !== undefined) service.replicas = patch.replicas;
      if (patch.size !== undefined) service.size = patch.size;
      const now = `${service.replicas} × ${service.size}`;
      if (was !== now)
        audit({
          actionId: "ops.scaleService",
          summary: `Changed ${service.name} from ${was} to ${now} in the working copy (${costDelta(round2(monthlyCostUsd(project.workingManifest) - before))}). Nothing is applied until a deploy.`,
          projectId: project.id,
          input: { serviceId, ...patch },
        });
      return clone(project);
    },

    /* -------------------------------- revisions ------------------------------ */

    async revisions(projectId: string): Promise<Revision[]> {
      await latency();
      return clone(revisionsOf(projectOf(projectId).id));
    },

    async revision(revisionId: string): Promise<RevisionDetail> {
      await latency();
      const revision = revisionOf(revisionId);
      const previous = db().revisions.find((r) => r.projectId === revision.projectId && r.number === revision.number - 1);
      return clone({ revision, changeset: diffManifests(previous?.manifest ?? EMPTY_MANIFEST, revision.manifest), previous });
    },

    /* --------------------------------- deploys ------------------------------- */

    async planDeploy(projectId: string, environmentId: string): Promise<DeployPlan> {
      await latency();
      const { project, env } = environmentIn(projectId, environmentId);
      return clone(buildPlan(project, env, project.workingManifest));
    },

    async executeDeploy(projectId: string, environmentId: string, message?: string): Promise<Deployment> {
      await latency();
      const { project, env } = environmentIn(projectId, environmentId);
      return clone(deployWorkingCopy(project, env, currentActor(), message));
    },

    async planRollback(environmentId: string, revisionId: string): Promise<DeployPlan> {
      await latency();
      const env = environmentOf(environmentId);
      const project = projectOf(env.projectId);
      const target = revisionOf(revisionId);
      if (target.projectId !== project.id) throw new ZenithError(`Revision r${target.number} belongs to another project.`, 404, "Pick a revision from this project's history.");
      const plan = buildPlan(project, env, target.manifest, { rollbackTo: target });
      if (!plan.blockedReason && !env.deployedRevisionId) plan.blockedReason = `${env.name} has nothing deployed yet, so there is nothing to roll back. Deploy the working copy first.`;
      if (!plan.blockedReason && env.deployedRevisionId === target.id) plan.blockedReason = `${env.name} already runs r${target.number}. Pick an earlier revision to roll back to.`;
      return clone(plan);
    },

    async executeRollback(environmentId: string, revisionId: string): Promise<Deployment> {
      await latency();
      const env = environmentOf(environmentId);
      return clone(rollbackTo(projectOf(env.projectId), env, revisionOf(revisionId), currentActor()));
    },

    async deployments(environmentId: string): Promise<Deployment[]> {
      await latency();
      return clone(deploymentsOf(environmentOf(environmentId).id));
    },

    async deployment(deploymentId: string): Promise<Deployment> {
      await latency();
      return clone(deploymentOf(deploymentId));
    },

    async cancelDeployment(deploymentId: string): Promise<void> {
      await latency();
      const dep = deploymentOf(deploymentId);
      requireRole("editor", "Cancelling a deployment", "deploy.cancel", { projectId: dep.projectId, environmentId: dep.environmentId });
      cancelDeploymentRun(dep.id);
    },

    subscribeDeployment(deploymentId: string, onEvent: (event: DeploymentEvent) => void, onDone?: () => void): () => void {
      return subscribe(deploymentId, onEvent, onDone);
    },

    /* --------------------------------- observe ------------------------------- */

    async health(environmentId: string): Promise<EnvironmentHealth> {
      await latency();
      const env = environmentOf(environmentId);
      return environmentHealth(env, projectOf(env.projectId));
    },

    async metrics(environmentId: string, range: MetricRange, serviceId?: string): Promise<MetricSeries[]> {
      await latency();
      return environmentMetrics(environmentOf(environmentId), range, serviceId);
    },

    async logs(environmentId: string, serviceId: string, opts?: { limit?: number }): Promise<LogLine[]> {
      await latency();
      return serviceLogs(environmentOf(environmentId), serviceId, opts?.limit ?? 300);
    },

    async cost(environmentId: string): Promise<CostEstimate> {
      await latency();
      return environmentCost(environmentOf(environmentId));
    },

    /* --------------------------------- security ------------------------------ */

    async findings(projectId: string): Promise<SecurityFinding[]> {
      await latency();
      const project = projectOf(projectId);
      const open = (f: SecurityFinding) => (f.status === "open" || f.status === "fixed_pending_deploy" ? 0 : 1);
      return clone(
        db()
          .findings.filter((f) => f.projectId === project.id)
          .sort((a, b) => open(a) - open(b) || SEVERITY[a.severity] - SEVERITY[b.severity] || (a.createdAt < b.createdAt ? 1 : -1)),
      );
    },

    async secrets(projectId: string): Promise<SecretRef[]> {
      await latency();
      const project = projectOf(projectId);
      return clone(
        db()
          .secrets.filter((x) => x.projectId === project.id)
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
    },

    /* --------------------------------- activity ------------------------------ */

    async audit(scope: AuditScope = {}): Promise<AuditEvent[]> {
      await latency();
      const events = db()
        .audit.filter((e) => (!scope.projectId || e.projectId === scope.projectId) && (!scope.environmentId || e.environmentId === scope.environmentId))
        .sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : a.id < b.id ? 1 : -1));
      return clone(events.slice(0, Math.max(1, scope.limit ?? 200)));
    },

    async alerts(projectId: string): Promise<{ rules: AlertRule[]; events: AlertEvent[] }> {
      await latency();
      const project = projectOf(projectId);
      const s = db();
      return clone({
        rules: s.alertRules.filter((r) => r.projectId === project.id),
        events: s.alertEvents.filter((e) => e.projectId === project.id).sort((a, b) => (a.firedAt < b.firedAt ? 1 : -1)),
      });
    },

    async acknowledgeAlert(projectId: string, eventId: string, note?: string): Promise<void> {
      await latency();
      const project = projectOf(projectId);
      const event = db().alertEvents.find((e) => e.id === eventId && e.projectId === project.id);
      if (!event) throw new ZenithError(`Alert "${eventId}" was not found in ${project.name}.`, 404, "Refresh Alerts — it may have been resolved and cleared.");
      requireRole("editor", "Acknowledging an alert", "alerts.acknowledge", { projectId: project.id, environmentId: event.environmentId });
      event.acknowledgedAt = nowIso();
      event.acknowledgedBy = currentActor();
      event.acknowledgedNote = note?.trim() || undefined;
      audit({ actionId: "alerts.acknowledge", summary: `Acknowledged "${event.summary}"`, projectId: project.id, environmentId: event.environmentId, input: { eventId, note: event.acknowledgedNote } });
    },

    async setAlertRuleEnabled(projectId: string, ruleId: string, enabled: boolean): Promise<void> {
      await latency();
      const project = projectOf(projectId);
      const rule = db().alertRules.find((r) => r.id === ruleId && r.projectId === project.id);
      if (!rule) throw new ZenithError(`Alert rule "${ruleId}" was not found in ${project.name}.`, 404, "Refresh Alerts and pick a rule from the list.");
      requireRole("editor", "Changing an alert rule", "alerts.updateRule", { projectId: project.id, environmentId: rule.environmentId });
      if (rule.enabled === enabled) return;
      rule.enabled = enabled;
      const env = db().environments.find((e) => e.id === rule.environmentId);
      audit({
        actionId: "alerts.updateRule",
        summary: `${enabled ? "Enabled" : "Paused"} the ${rule.kind.replace(/_/g, " ")} rule on ${env?.name ?? "its environment"}.${enabled ? "" : " It will not fire until it is enabled again."}`,
        projectId: project.id,
        environmentId: rule.environmentId,
        input: { ruleId, enabled },
      });
    },

    /* --------------------------------- approvals ----------------------------- */

    async approvals(): Promise<Approval[]> {
      await latency();
      return clone(pendingApprovals().map((p) => p.approval));
    },

    async decideApproval(approvalId: string, decision: "approve" | "reject", note?: string): Promise<void> {
      await latency();
      const pending = pendingApprovals().find((p) => p.approval.id === approvalId);
      if (!pending) throw new ZenithError("This approval is no longer waiting — it was already decided, or what it was for was cancelled.", 404, "Refresh Approvals to see what still needs a decision.");
      pending.decide(decision, note?.trim() || undefined);
    },

    /* --------------------------------- navigator ----------------------------- */

    async navigatorRuns(projectId: string): Promise<NavigatorRun[]> {
      await latency();
      const project = projectOf(projectId);
      return clone(newestFirst(db().runs.filter((r) => r.projectId === project.id)));
    },

    async navigatorRun(runId: string): Promise<NavigatorRun> {
      await latency();
      return clone(runOf(runId));
    },

    async startNavigatorRun(projectId: string, goal: string): Promise<NavigatorRun> {
      await latency();
      return clone(startRun(projectOf(projectId), goal));
    },

    async approveNavigatorStep(runId: string, stepId: string): Promise<NavigatorRun> {
      await latency();
      return clone(approveStep(runId, stepId));
    },

    async cancelNavigatorRun(runId: string): Promise<void> {
      await latency();
      const run = runOf(runId);
      requireRole("editor", "Cancelling a Navigator run", "navigator.cancel", { projectId: run.projectId });
      cancelRun(run.id);
    },

    async setAutonomy(level: AutonomyLevel): Promise<void> {
      await latency();
      if (!LEVELS.includes(level)) throw new ZenithError(`"${String(level)}" is not an autonomy level.`, 400, `Pick one of ${LEVELS.join(", ")}.`);
      requireRole("admin", "Changing Navigator autonomy", "workspace.setAutonomy");
      const s = db();
      if (s.autonomy === level) return;
      s.autonomy = level;
      audit({ actionId: "workspace.setAutonomy", summary: `Navigator autonomy set to ${level}: ${AUTONOMY_MEANING[level].replace(/^E/, "it e").replace(/^P/, "it p").replace(/\.$/, "")}.`, input: { level } });
    },

    /* -------------------------------- connections ---------------------------- */

    async verifyConnection(connectionId: string): Promise<void> {
      await latency();
      const connection = connectionOf(connectionId);
      requireRole("editor", "Verifying a connection", "connection.verify");
      const provider = providerInfo(connection.provider);
      const was = connection.status;
      connection.status = "connecting";
      await sleep(900);
      connection.lastCheckedAt = nowIso();
      if (provider && provider.availability !== "available") {
        // Honest outcome: a Preview or Planned provider cannot be verified, so it never turns healthy.
        connection.status = was;
        const reason = `${provider.displayName} is a ${provider.availability === "preview" ? "Preview" : "Planned"} provider: Zenith can ${provider.availability === "preview" ? "plan and export Terraform for it, but cannot verify or deploy through this connection yet" : "not connect to it yet"}.`;
        audit({ actionId: "connection.verify", summary: `${connection.label} could not be verified.`, result: "error", error: reason, input: { connectionId } });
        throw new ZenithError(reason, 409, "Use the Zenith Sandbox connection to deploy now; AWS export is available on the web.");
      }
      connection.status = "healthy";
      audit({
        actionId: "connection.verify",
        summary: connection.provider === "sandbox" ? `${connection.label} is reachable. In-process simulator, always available.` : `${connection.label} is reachable (simulated check — the demo contacts nothing).`,
        input: { connectionId },
      });
    },
  };
}

let client: ZenithClient | undefined;

/** The demo workspace client. Synchronous, and the same instance on every call. */
export function createDemoClient(): ZenithClient {
  return (client ??= build());
}
