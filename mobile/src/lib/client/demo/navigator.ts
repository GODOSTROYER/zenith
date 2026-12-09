/**
 * The demo Navigator: a deterministic planner and a small executor.
 *
 * A goal in English becomes steps that call the same actions people use
 * (see `ACTION_CATALOG`) — there is no model here and no second vocabulary.
 * How far a run goes on its own is the autonomy dial's decision, never the
 * planner's: observe and plan stop at a readable plan, approve waits on every
 * change, bounded runs low-risk steps itself, autonomous stops only for
 * high-risk ones. A run that deployed ends with a verification that says
 * `simulated: true`, because the sandbox inspected nothing real.
 */
import type { AutonomyLevel, BindingCapability, Environment, NavigatorRun, NavigatorStep, Project, ResourceKind, Risk, Role, ServiceSize } from "@/lib/types";

import { ZenithError } from "../contract";
import { bindingEnv, diffManifests, EMPTY_MANIFEST, tally } from "./diff";
import { buildPlan, deploymentOutcome, deployWorkingCopy, pendingChanges, rollbackTo } from "./deploys";
import { cancel as cancelDeployment, whenSettled } from "./engine";
import { monthlyCostUsd, round2 } from "./pricing";
import { SANDBOX_CHECK, SIMULATION_NOTE } from "./seed";
import { audit, clone, db, deployedManifest, deploymentsOf, isTerminal, NAVIGATOR, nextId, nowIso, projectOf, requireRole, revisionOf, runOf } from "./store";

const PLANNING_MS = 2500;
const STEP_MS = 2000;

/** Steps that only read. They never need approval and never change anything. */
const READ_ONLY = ["ops.investigate", "deploy.plan"];
const isExecutable = (actionId: string): boolean => !actionId.startsWith("_");

const AUTONOMY_STOP: Partial<Record<AutonomyLevel, string>> = {
  observe: "Autonomy is set to observe — the Navigator explains and suggests, and never executes. Raise it to approve to run this.",
  plan: "Autonomy is set to plan — the Navigator prepares but never executes. Raise it to approve to run this.",
};

const timers = new Map<string, ReturnType<typeof setTimeout>>();
const approvedSteps = new Map<string, Set<string>>();
const costAtStart = new Map<string, number>();
/** what the planner could not turn into a change, said in the run's summary */
const notes = new Map<string, string>();

const usd = (n: number): string => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
const delta = (n: number): string => (Math.abs(n) < 0.005 ? "no cost change" : `${n > 0 ? "+" : "−"}${usd(Math.abs(n))}/mo, estimate`);

/* --------------------------------- planning -------------------------------- */

type Draft = Pick<NavigatorStep, "title" | "rationale" | "actionId" | "input" | "risk"> & { requiredRole?: Role; env?: Environment };

function environmentsOf(project: Project): Environment[] {
  return db().environments.filter((e) => e.projectId === project.id);
}

/** The environment a goal is about. Production only when the goal says so. */
function targetEnvironment(project: Project, goal: string): Environment | undefined {
  const envs = environmentsOf(project);
  const named = envs.find((e) => new RegExp(`\\b${e.name}\\b`, "i").test(goal)) ?? (/\bprod\b/i.test(goal) ? envs.find((e) => e.class === "production") : undefined);
  return named ?? envs.find((e) => e.class === "staging") ?? envs.find((e) => e.class === "sandbox") ?? envs[0];
}

const deployRisk = (env: Environment): Risk => (env.class === "production" ? "high" : "medium");

function deployStep(env: Environment): Draft {
  return {
    title: `Deploy to ${env.name}`,
    rationale: env.policies.approvalRequired
      ? `Applies the working copy to ${env.name} after showing the plan. ${env.name} requires approval, so the deployment waits for an admin before anything applies.`
      : `Applies the working copy to ${env.name} after showing the plan. ${env.name} needs no approval step of its own.`,
    actionId: "deploy.apply",
    input: { environmentId: env.id },
    risk: deployRisk(env),
    requiredRole: "editor",
    env,
  };
}

const clarify = (title: string, rationale: string): Draft => ({ title, rationale, actionId: "_clarify", input: {}, risk: "low" });

function planGoal(project: Project, goal: string, meta: { note?: string } = {}): Draft[] {
  const m = project.workingManifest;
  const text = goal.toLowerCase();
  const env = targetEnvironment(project, goal);
  const named = m.services.find((s) => text.includes(s.name.toLowerCase()));
  const drafts: Draft[] = [];

  if (/\broll(?:ing|ed)?\b.*\bback\b|\brollback\b|\brevert\b|\bundo\b/.test(text)) {
    if (!env) return [clarify("Needs an environment", `${project.name} has no environment to roll back. Create one first.`)];
    const history = deploymentsOf(env.id).filter((d) => d.status === "succeeded");
    const previous = history.find((d) => d.revisionId !== env.deployedRevisionId);
    if (!env.deployedRevisionId || !previous)
      return [
        {
          title: `Cannot roll ${env.name} back`,
          rationale: `${env.name} has ${env.deployedRevisionId ? "only ever run one revision" : "nothing deployed"}, so there is no earlier revision to return to. Deploy a change first; rollback needs history.`,
          actionId: "_blocked",
          input: {},
          risk: "low",
        },
      ];
    const target = revisionOf(previous.revisionId);
    return [
      {
        title: `Roll ${env.name} back to r${target.number}`,
        rationale: `Redeploys r${target.number}, the revision that was live in ${env.name} before the current one. Rollback restores the system definition, not data written since.`,
        actionId: "deploy.rollback",
        input: { environmentId: env.id, revisionId: target.id },
        risk: deployRisk(env),
        requiredRole: "editor",
        env,
      },
    ];
  }

  if (/\bscale\b|replica|backlog|capacity|\btraffic\b|\bspike\b/.test(text)) {
    const wantsWorker = /worker|queue|backlog|\bjobs?\b/.test(text);
    const service = named ?? (wantsWorker ? m.services.find((s) => s.kind === "worker") : undefined) ?? m.services.find((s) => s.kind === "web") ?? m.services[0];
    if (!service) return [clarify("Needs a service to scale", `${project.name} has no services yet. Add one, or start from a blueprint, then ask again.`)];
    const asked = text.match(/\bto (\d+)\b|\b(\d+) (?:replicas?|workers?|instances?)\b/);
    const down = /\bdown\b|fewer|reduce|shrink/.test(text);
    const replicas = Math.max(1, Math.min(10, asked ? Number(asked[1] ?? asked[2]) : service.replicas + (down ? -1 : 1)));
    if (replicas === service.replicas) return [clarify(`${service.name} already runs ${replicas} replica${replicas === 1 ? "" : "s"}`, `Nothing to change: the working copy already has ${service.name} at ${replicas}. Name a different count, for example "scale ${service.name} to ${replicas + 1}".`)];
    drafts.push({
      title: `Scale ${service.name} to ${replicas} replica${replicas === 1 ? "" : "s"}`,
      rationale: `Changes ${service.name} from ${service.replicas} to ${replicas} replica${replicas === 1 ? "" : "s"} in the working copy, with the cost delta shown before anything is deployed.`,
      actionId: "ops.scaleService",
      input: { serviceId: service.id, replicas },
      risk: "low",
      requiredRole: "editor",
    });
    if (env) drafts.push(deployStep(env));
    return drafts;
  }

  if (/\bcache\b|\bredis\b/.test(text)) {
    const consumer = named ?? m.services.find((s) => s.kind === "web") ?? m.services[0];
    const existing = m.resources.find((r) => r.kind === "redis");
    if (existing && (!consumer || m.bindings.some((b) => b.from === consumer.id && b.to === existing.id)))
      return [clarify(`${project.name} already has a Redis cache`, `"${existing.name}" is in the working copy${consumer ? ` and ${consumer.name} is connected to it` : ""}. If it is not deployed yet, ask me to deploy, or plan the deploy yourself.`)];
    const name = existing?.name ?? (m.resources.some((r) => r.name === "cache") || m.services.some((s) => s.name === "cache") ? "redis-cache" : "cache");
    if (!existing)
      drafts.push({
        title: `Add Redis cache "${name}"`,
        rationale: "Adds a managed redis to the working copy. Its cost appears in the plan before you deploy.",
        actionId: "system.addResource",
        input: { kind: "redis", name, size: "small" },
        risk: "low",
        requiredRole: "editor",
      });
    if (consumer)
      drafts.push({
        title: `Connect ${consumer.name} to ${name}`,
        rationale: `Zenith picks the capability from what ${name} is, injects the connection config into ${consumer.name}, and opens the network path.`,
        actionId: "system.bind",
        input: { from: consumer.id, to: name, capability: "cache" },
        risk: "low",
        requiredRole: "editor",
      });
    if (env) drafts.push(deployStep(env));
    return drafts;
  }

  if (/\bwhy\b|fail|investigat|what happened|broken|\berrors?\b/.test(text))
    return [
      {
        title: "Investigate the last failure",
        rationale: `Reads the newest failed deployment${env ? ` in ${env.name}` : ""} and its step log. Read-only.`,
        actionId: "ops.investigate",
        input: { environmentId: env?.id, failuresOnly: true },
        risk: "low",
        requiredRole: "viewer",
      },
    ];

  if (/\bdeploy\b|\bship\b|\brelease\b|\bpromote\b/.test(text) && env) {
    if (pendingChanges(project, env) === 0)
      return [{ title: `Nothing to deploy to ${env.name}`, rationale: `${env.name} already runs this exact system. Change something in the working copy first, then ask again.`, actionId: "_blocked", input: {}, risk: "low" }];
    return [
      {
        title: `Plan the deploy to ${env.name}`,
        rationale: `Reads the difference between the working copy and what is live in ${env.name}, with its cost delta and warnings. Read-only.`,
        actionId: "deploy.plan",
        input: { environmentId: env.id },
        risk: "low",
        requiredRole: "viewer",
        env,
      },
      deployStep(env),
    ];
  }

  // Anything else: look first, suggest second. Both steps only read, so the run ends as a
  // completed inspection; what was not understood is said in the run's summary instead of
  // as a step that could never run.
  drafts.push({
    title: `Inspect ${project.name} and its environments`,
    rationale: "Reads what each environment runs, its health and what the working copy would change. Read-only.",
    actionId: "ops.investigate",
    input: {},
    risk: "low",
    requiredRole: "viewer",
  });
  const behind = environmentsOf(project).find((e) => pendingChanges(project, e) > 0 && e.class !== "production") ?? environmentsOf(project).find((e) => pendingChanges(project, e) > 0);
  if (behind)
    drafts.push({
      title: `Plan the deploy to ${behind.name}`,
      rationale: `Reads the difference between the working copy and what is live in ${behind.name}, with its cost delta and warnings. Read-only.`,
      actionId: "deploy.plan",
      input: { environmentId: behind.id },
      risk: "low",
      requiredRole: "viewer",
      env: behind,
    });
  const example = m.services[0]?.name ?? "web";
  meta.note = `I looked rather than changed anything, because I did not find a change I know how to make in "${goal.trim()}". Try "scale ${example} to 2 replicas", "add a redis cache and deploy to staging" or "roll staging back" — every Navigator step is an action you can also run yourself.`;
  return drafts;
}

function needsApproval(level: AutonomyLevel, draft: Draft): boolean {
  if (!isExecutable(draft.actionId) || READ_ONLY.includes(draft.actionId)) return false;
  if (level === "bounded") return draft.risk !== "low";
  if (level === "autonomous") return draft.risk === "high" || !!draft.env?.policies.approvalRequired;
  return true;
}

/* -------------------------------- lifecycle -------------------------------- */

export function startRun(project: Project, goal: string): NavigatorRun {
  const trimmed = goal.trim();
  if (!trimmed) throw new ZenithError("The Navigator needs a goal to plan toward.", 400, 'Say what you want in a sentence, for example "scale the worker to 2 replicas".');
  const s = db();
  const run: NavigatorRun = { id: nextId("run"), projectId: project.id, goal: trimmed.slice(0, 2000), status: "planning", steps: [], createdAt: nowIso() };
  s.runs.push(run);
  s.runRequesters[run.id] = { type: "user", id: s.user.id, name: s.user.name };
  audit({ actionId: "navigator.run", summary: `Asked the Navigator: "${run.goal}".`, projectId: project.id, input: { runId: run.id } });
  timers.set(
    run.id,
    setTimeout(() => {
      timers.delete(run.id);
      if (run.status !== "planning") return;
      const level = db().autonomy;
      const meta: { note?: string } = {};
      const drafts = planGoal(project, run.goal, meta);
      if (meta.note) notes.set(run.id, meta.note);
      run.steps = drafts.map(
        ({ env: _env, ...draft }, i): NavigatorStep => ({ id: `${run.id}_s${i + 1}`, seq: i + 1, ...draft, needsApproval: needsApproval(level, { ...draft, env: _env }), status: "proposed" }),
      );
      audit({
        actor: NAVIGATOR,
        actionId: "navigator.plan",
        summary: `Planned ${run.steps.length} step${run.steps.length === 1 ? "" : "s"} for "${run.goal}": ${run.steps.map((x) => x.title).join("; ")}.`,
        projectId: project.id,
        input: { runId: run.id },
      });
      advance(run);
    }, PLANNING_MS),
  );
  return run;
}

/** Run every step that may run now; stop at the first one that waits on a person, or finish. */
function advance(run: NavigatorRun): void {
  if (run.status === "cancelled" || run.status === "failed" || run.status === "done") return;
  const stop = AUTONOMY_STOP[db().autonomy];
  const executable = run.steps.filter((s) => isExecutable(s.actionId));

  if (stop && run.status === "planning") {
    // Observe and plan end at a plan a person can read and run themselves.
    run.status = "done";
    run.endedAt = nowIso();
    run.summary = executable.length ? `Plan complete: ${executable.length} step${executable.length === 1 ? "" : "s"} proposed, none executed. ${stop}` : "Plan complete: nothing here can be executed. Read the steps for what to try instead.";
    const note = notes.get(run.id);
    if (note) run.summary = `${run.summary} ${note}`;
    notes.delete(run.id);
    return;
  }

  const next = run.steps.find((s) => s.status === "proposed");
  if (!next) return finalize(run);
  if (!isExecutable(next.actionId)) {
    next.status = "skipped";
    return advance(run);
  }
  if (next.needsApproval && !approvedSteps.get(run.id)?.has(next.id)) {
    run.status = "awaiting_approval";
    return;
  }

  if (!costAtStart.has(run.id)) costAtStart.set(run.id, monthlyCostUsd(projectOf(run.projectId).workingManifest));
  run.status = "executing";
  next.status = "running";
  timers.set(
    run.id,
    setTimeout(() => {
      timers.delete(run.id);
      if (run.status !== "executing") return;
      execute(run, next);
    }, STEP_MS),
  );
}

function completeStep(run: NavigatorRun, step: NavigatorStep, result: { ok: boolean; summary: string }): void {
  if (run.status !== "executing") return; // cancelled while the step was in flight
  step.status = result.ok ? "done" : "failed";
  step.resultSummary = result.ok ? result.summary : `${step.title} failed.`;
  if (!result.ok) step.error = result.summary;
  if (!result.ok) return finalize(run);
  advance(run);
}

function execute(run: NavigatorRun, step: NavigatorStep): void {
  const project = projectOf(run.projectId);
  const input = (step.input ?? {}) as Record<string, unknown>;
  const scope = { projectId: project.id, environmentId: typeof input.environmentId === "string" ? input.environmentId : undefined };
  try {
    if (step.actionId === "deploy.apply" || step.actionId === "deploy.rollback") {
      const env = db().environments.find((e) => e.id === input.environmentId);
      if (!env) throw new ZenithError("The environment this step targets no longer exists.", 404, "Plan the goal again.");
      const dep = step.actionId === "deploy.apply" ? deployWorkingCopy(project, env, NAVIGATOR) : rollbackTo(project, env, revisionOf(String(input.revisionId)), NAVIGATOR);
      step.deploymentId = dep.id;
      if (dep.status === "awaiting_approval") return completeStep(run, step, deploymentOutcome(dep.id));
      whenSettled(dep.id, () => completeStep(run, step, deploymentOutcome(dep.id)));
      return;
    }
    const summary = perform(project, step.actionId, input);
    audit({ actor: NAVIGATOR, actionId: step.actionId, summary, input: step.input, ...scope });
    completeStep(run, step, { ok: true, summary });
  } catch (error) {
    const message = error instanceof ZenithError && error.fix ? `${error.message} ${error.fix}` : error instanceof Error ? error.message : "The step failed without a message.";
    audit({ actor: NAVIGATOR, actionId: step.actionId, summary: `${step.title} failed.`, result: "error", error: message, input: step.input, ...scope });
    completeStep(run, step, { ok: false, summary: message });
  }
}

const RESOURCE_LABEL: Record<string, string> = { postgres: "Postgres database", redis: "Redis cache", queue: "queue", object_store: "object store", email: "email sender" };

/** The effect of one non-deploy step on the working copy (or a read-only answer). Returns its result sentence. */
function perform(project: Project, actionId: string, input: Record<string, unknown>): string {
  const m = project.workingManifest;
  const before = monthlyCostUsd(m);
  const change = () => delta(round2(monthlyCostUsd(m) - before));

  switch (actionId) {
    case "ops.scaleService": {
      const service = m.services.find((s) => s.id === input.serviceId);
      if (!service) throw new ZenithError(`This system has no service "${String(input.serviceId)}".`, 404, "Plan the goal again — the system changed since this plan was written.");
      const was = `${service.replicas} ${service.size} replica${service.replicas === 1 ? "" : "s"}`;
      if (typeof input.replicas === "number") service.replicas = input.replicas;
      if (typeof input.size === "string") service.size = input.size as ServiceSize;
      return `Scaled ${service.name} from ${was} to ${service.replicas} ${service.size} replica${service.replicas === 1 ? "" : "s"} in the working copy (${change()}). Deploy to apply it.`;
    }
    case "system.addResource": {
      const name = String(input.name);
      const kind = input.kind as ResourceKind;
      if (m.resources.some((r) => r.name === name) || m.services.some((s) => s.name === name))
        throw new ZenithError(`This system already has a node called "${name}".`, 409, "Names must be unique within a project. Plan the goal again and the Navigator will pick another.");
      m.resources.push({ id: name, name, kind, config: {}, size: (input.size as ServiceSize) ?? "small", ownership: "managed" });
      return `Added ${RESOURCE_LABEL[kind] ?? kind} "${name}" (${String(input.size ?? "small")}) to the working copy (${change()}). Deploy to apply it.`;
    }
    case "system.bind": {
      const from = m.services.find((s) => s.id === input.from);
      const to = m.resources.find((r) => r.id === input.to) ?? m.services.find((s) => s.id === input.to);
      if (!from || !to) throw new ZenithError(`Cannot connect ${String(input.from)} to ${String(input.to)}: one of them is not in the working copy.`, 409, "Run the step that adds it first, or plan the goal again.");
      const existing = m.bindings.find((b) => b.from === from.id && b.to === to.id);
      if (existing) return `${from.name} is already connected to ${to.name}.`;
      const capability = (input.capability as BindingCapability | undefined) ?? "http";
      const binding = { id: m.bindings.some((b) => b.id === `${from.id}-${to.id}`) ? nextId("bnd") : `${from.id}-${to.id}`, from: from.id, to: to.id, capability, note: `${from.name} uses ${to.name}.` };
      m.bindings.push(binding);
      const env = bindingEnv(m, binding);
      return `Connected ${from.name} to ${to.name} (${capability}). The binding injects ${env.length > 2 ? `${env[0]} and ${env.length - 1} more variables` : env.join(" and ")}. Deploy to apply it.`;
    }
    case "deploy.plan": {
      const env = db().environments.find((e) => e.id === input.environmentId);
      if (!env) throw new ZenithError("The environment this step targets no longer exists.", 404, "Plan the goal again.");
      const plan = buildPlan(project, env, m);
      if (plan.changeset.items.length === 0) return `${env.name} already runs this exact system — nothing to deploy.`;
      return `${tally(plan.changeset)} between the working copy and ${env.name} (${delta(plan.changeset.totalCostDeltaUsd)}; projected ${usd(plan.changeset.projectedMonthlyUsd)}/mo). ${plan.approvalRequired ? "It will wait for approval." : "No approval step."}`;
    }
    case "ops.investigate":
      return investigate(project, typeof input.environmentId === "string" ? input.environmentId : undefined, input.failuresOnly === true);
    default:
      throw new ZenithError(`The demo Navigator cannot run ${actionId}.`, 501, "Make this change yourself, or try a goal about scaling, caching, deploying or rolling back.");
  }
}

function investigate(project: Project, environmentId: string | undefined, failuresOnly: boolean): string {
  const s = db();
  const envs = s.environments.filter((e) => e.projectId === project.id && (!environmentId || e.id === environmentId));
  const failures = s.deployments
    .filter((d) => envs.some((e) => e.id === d.environmentId) && (d.status === "failed" || d.status === "rolled_back"))
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  const last = failures[0];
  if (failuresOnly || environmentId) {
    if (!last) return `No deployment has failed${envs.length === 1 ? ` in ${envs[0]!.name}` : ""}. There is nothing to investigate.`;
    const env = envs.find((e) => e.id === last.environmentId)!;
    const failedStep = last.steps.find((x) => x.status === "failed");
    const newer = deploymentsOf(env.id).find((d) => d.status === "succeeded" && d.createdAt > last.createdAt);
    return `r${revisionOf(last.revisionId).number} ${last.status === "rolled_back" ? "was rolled back" : "failed"} in ${env.name}${failedStep ? ` at "${failedStep.title}"` : ""}: ${last.error ?? "no provider detail was recorded"}${newer ? ` A later deployment (r${revisionOf(newer.revisionId).number}) succeeded, so ${env.name} is not on the failed revision.` : ""}`;
  }
  const lines = envs.map((env) => {
    const running = s.revisions.find((r) => r.id === env.deployedRevisionId);
    const pending = pendingChanges(project, env);
    const troubled = Object.keys(s.degraded[env.id] ?? {});
    if (!running) return `${env.name} has nothing deployed`;
    return `${env.name} runs r${running.number}${troubled.length ? ` with ${troubled.join(", ")} degraded` : ""}${pending ? ` and is ${pending} change${pending === 1 ? "" : "s"} behind the working copy` : ""}`;
  });
  return `${project.name}: ${lines.join("; ")}. The working system is estimated at ${usd(monthlyCostUsd(project.workingManifest))}/mo.`;
}

function finalize(run: NavigatorRun): void {
  const project = projectOf(run.projectId);
  const failure = run.steps.find((s) => s.status === "failed");
  const done = run.steps.filter((s) => s.status === "done");
  const costBefore = costAtStart.get(run.id) ?? monthlyCostUsd(project.workingManifest);
  const costAfter = monthlyCostUsd(project.workingManifest);
  costAtStart.delete(run.id);
  approvedSteps.delete(run.id);
  run.endedAt = nowIso();

  const parts: string[] = [];
  if (failure) {
    run.status = "failed";
    parts.push(`Stopped at step ${failure.seq} — ${failure.title}. ${failure.error ?? "No detail was recorded."}`);
    parts.push(done.length ? `${done.length} earlier step(s) did complete and are still applied; nothing was rolled back automatically.` : "Nothing was changed.");
  } else {
    run.status = "done";
    const unmet = run.steps.find((s) => !isExecutable(s.actionId));
    if (done.length === 0) parts.push(unmet ? `Nothing ran. ${unmet.title}: ${unmet.rationale}` : "Nothing to run — this plan has no executable steps.");
    else {
      if (done.length > 1) parts.push(`Completed ${done.length} steps for "${run.goal}".`);
      parts.push(...done.map((s) => (s.resultSummary ?? s.title).replace(/\s*Deploy to apply it\.\s*$/, "")));
      const deployed = done.some((s) => s.deploymentId);
      if (!deployed && done.some((s) => s.actionId.startsWith("system.") || s.actionId === "ops.scaleService")) parts.push("These edits are in the working copy — deploy to apply them to an environment.");
    }
  }
  const note = notes.get(run.id);
  if (note && !failure) parts.push(note);
  notes.delete(run.id);
  if (Math.abs(costAfter - costBefore) >= 0.005) parts.push(`Estimated monthly cost of the working system: ${usd(costBefore)} → ${usd(costAfter)} (${delta(round2(costAfter - costBefore)).replace(", estimate", "")}).`);
  run.summary = parts.join(" ");

  // Verification: what the provider can attest to. In the sandbox that is a simulation, and it says so.
  const deployments = run.steps.filter((s) => s.deploymentId && s.status === "done").map((s) => db().deployments.find((d) => d.id === s.deploymentId)!);
  const finished = deployments.filter((d) => d && d.status === "succeeded");
  const waiting = deployments.filter((d) => d && d.status === "awaiting_approval");
  if (finished.length) {
    run.verification = {
      scope: "run",
      source: "provider",
      status: "passed",
      simulated: true,
      checkedAt: nowIso(),
      evidenceRef: `navigator:${run.id}:verification:${nextId("evd")}`,
      checks: finished.map((d) => ({ deploymentId: d.id, revisionId: d.revisionId, provider: "sandbox" as const, detail: SANDBOX_CHECK, passed: true })),
    };
    run.verificationNote = SIMULATION_NOTE;
  } else if (waiting.length) {
    run.verificationPending = true;
    run.verificationNote = "Nothing has been applied yet: the deployment is waiting for approval. There is nothing to verify until it runs.";
  }
  audit({
    actor: NAVIGATOR,
    actionId: "navigator.finish",
    summary: failure ? `Run stopped at step ${failure.seq}: ${failure.title}.` : `Run finished: ${done.length} step${done.length === 1 ? "" : "s"} completed for "${run.goal}".`,
    result: failure ? "error" : "ok",
    error: failure?.error,
    projectId: project.id,
    input: { runId: run.id },
  });
}

/** Approve one step. It runs (about two seconds, longer for a deploy), then the run carries on or finishes. */
export function approveStep(runId: string, stepId: string): NavigatorRun {
  const run = runOf(runId);
  const step = run.steps.find((s) => s.id === stepId);
  if (!step) throw new ZenithError(`Step "${stepId}" is not part of this run.`, 404, "Reload the run and approve one of the steps it lists.");
  if (run.status !== "awaiting_approval")
    throw new ZenithError(
      run.status === "executing" ? "This run is already executing." : `This run is ${run.status}, so its steps can no longer be approved.`,
      409,
      run.status === "executing" ? "Wait for the current step to finish, then approve the next one." : "Start a new run from the Navigator to pick the goal back up.",
    );
  if (step.status !== "proposed") throw new ZenithError(`"${step.title}" is already ${step.status}.`, 409, "Approve a step that is still proposed.");
  const stop = AUTONOMY_STOP[db().autonomy];
  if (stop) throw new ZenithError(stop, 409, "Raise the autonomy dial to approve or higher, then approve the step again.");
  requireRole(step.requiredRole ?? "editor", `Approving "${step.title}"`, step.actionId, { projectId: run.projectId });

  if (!approvedSteps.has(run.id)) approvedSteps.set(run.id, new Set());
  approvedSteps.get(run.id)!.add(step.id);
  audit({ actionId: "navigator.approve", summary: `Approved step ${step.seq} — ${step.title}.`, projectId: run.projectId, input: { runId: run.id, stepId: step.id } });
  advance(run);
  return run;
}

export function cancelRun(runId: string, why: "cancelled" | "rejected" = "cancelled", note?: string): void {
  const run = runOf(runId);
  if (run.status === "done" || run.status === "failed" || run.status === "cancelled")
    throw new ZenithError(`This run is already ${run.status}, so there is nothing to cancel.`, 409, "Start a new run from the Navigator if you want to try the goal again.");
  const timer = timers.get(run.id);
  if (timer) clearTimeout(timer);
  timers.delete(run.id);
  approvedSteps.delete(run.id);
  costAtStart.delete(run.id);
  notes.delete(run.id);

  const done = run.steps.filter((s) => s.status === "done").length;
  run.status = "cancelled";
  run.endedAt = nowIso();
  for (const step of run.steps) {
    if (step.status === "running" && step.deploymentId) {
      const dep = db().deployments.find((d) => d.id === step.deploymentId);
      if (dep && !isTerminal(dep.status)) cancelDeployment(dep.id);
    }
    if (step.status === "proposed" || step.status === "running") step.status = "skipped";
  }
  run.summary =
    why === "rejected"
      ? `You rejected the next step${note ? ` — ${note}` : ""}, so the run stopped. ${done ? `${done} earlier step(s) are still applied.` : "Nothing was changed."}`
      : done
        ? `You cancelled the run — the steps that had not started were skipped. ${done} earlier step(s) are still applied.`
        : "Cancelled before any of the remaining steps ran.";
  audit({ actionId: "navigator.cancel", summary: why === "rejected" ? `Rejected the Navigator's next step for "${run.goal}".` : `Cancelled the Navigator run for "${run.goal}".`, projectId: run.projectId, input: { runId: run.id } });
}

/** What approving a step would add to the monthly estimate, when that can be known up front. */
export function stepCostDelta(run: NavigatorRun, step: NavigatorStep): number | undefined {
  const project = db().projects.find((p) => p.id === run.projectId);
  if (!project) return undefined;
  const input = (step.input ?? {}) as Record<string, unknown>;
  const m = clone(project.workingManifest);
  const before = monthlyCostUsd(m);
  if (step.actionId === "ops.scaleService") {
    const service = m.services.find((s) => s.id === input.serviceId);
    if (!service) return undefined;
    if (typeof input.replicas === "number") service.replicas = input.replicas;
    if (typeof input.size === "string") service.size = input.size as ServiceSize;
    return round2(monthlyCostUsd(m) - before);
  }
  if (step.actionId === "system.addResource") {
    m.resources.push({ id: "_new", name: "_new", kind: input.kind as ResourceKind, config: {}, size: (input.size as ServiceSize) ?? "small", ownership: "managed" });
    return round2(monthlyCostUsd(m) - before);
  }
  if (step.actionId === "deploy.apply") {
    const env = db().environments.find((e) => e.id === input.environmentId);
    return env ? diffManifests(deployedManifest(env) ?? EMPTY_MANIFEST, project.workingManifest).totalCostDeltaUsd : undefined;
  }
  return undefined;
}
