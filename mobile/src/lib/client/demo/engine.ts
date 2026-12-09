/**
 * The simulated deployment engine.
 *
 * A deployment is a script of timed events — status changes, steps moving
 * pending → running → done, the sandbox's log lines, outputs — played out over
 * 12–18 seconds with plain timers. Every event is recorded, so a subscriber
 * that arrives late gets the whole stream replayed in order and then follows
 * it live. Demo deploys always succeed unless someone cancels them.
 */
import type { Deployment, DeploymentEvent, DeploymentStatus, Environment, Output, Revision, StepStatus } from "@/lib/types";

import { ZenithError } from "../contract";
import { planSteps } from "./diff";
import { stepScript, type ScriptLine } from "./script";
import { audit, clone, db, deploymentOf, environmentOf, isTerminal, nowIso, projectOf, revisionOf, SYSTEM } from "./store";

/* --------------------------------- events --------------------------------- */

type EventBody =
  | { type: "status"; status: DeploymentStatus }
  | { type: "step"; stepId: string; status: StepStatus; error?: string }
  | { type: "log"; stepId: string; line: string; stream: "info" | "provider" }
  | { type: "output"; output: Output };

const listeners = new Map<string, Set<() => void>>();
const settled = new Map<string, ((deployment: Deployment) => void)[]>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function record(dep: Deployment, body: EventBody, ts = nowIso()): void {
  const stream = eventsOf(dep);
  stream.push({ ts, deploymentId: dep.id, seq: stream.length + 1, ...body } as DeploymentEvent);
}

function notify(deploymentId: string): void {
  for (const pump of [...(listeners.get(deploymentId) ?? [])]) pump();
}

/** The recorded stream for a deployment; history from the seed is reconstructed from its steps. */
export function eventsOf(dep: Deployment): DeploymentEvent[] {
  const s = db();
  if (!s.events[dep.id]) {
    s.events[dep.id] = [];
    replayHistory(dep);
  }
  return s.events[dep.id]!;
}

function scriptFor(dep: Deployment, step: Deployment["steps"][number], env: Environment, revision: Revision, failed = false) {
  return stepScript({ deploymentId: dep.id, revisionId: revision.id, revisionNumber: revision.number, env, manifest: revision.manifest, step, failed });
}

/** Rebuild the event stream of a deployment that finished (or paused) before anyone was watching. */
function replayHistory(dep: Deployment): void {
  const env = db().environments.find((e) => e.id === dep.environmentId);
  const revision = db().revisions.find((r) => r.id === dep.revisionId);
  record(dep, { type: "status", status: "planning" }, dep.createdAt);
  if (dep.status === "awaiting_approval") {
    record(dep, { type: "status", status: "awaiting_approval" }, dep.createdAt);
    return;
  }
  if (!env || !revision) return;
  if (dep.startedAt) record(dep, { type: "status", status: "applying" }, dep.startedAt);
  let verifying = false;
  for (const step of dep.steps) {
    if (step.status === "skipped" || step.status === "pending" || !step.startedAt) continue;
    if (step.phase === "verify" && !verifying) {
      verifying = true;
      record(dep, { type: "status", status: "verifying" }, step.startedAt);
    }
    const start = Date.parse(step.startedAt);
    const end = Date.parse(step.endedAt ?? step.startedAt);
    const script = scriptFor(dep, step, env, revision, step.status === "failed");
    record(dep, { type: "step", stepId: step.id, status: "running" }, step.startedAt);
    script.lines.forEach(([line, stream], i) => record(dep, { type: "log", stepId: step.id, line, stream }, new Date(start + ((end - start) * (i + 1)) / (script.lines.length + 1)).toISOString()));
    if (step.status === "failed") {
      record(dep, { type: "step", stepId: step.id, status: "failed", error: step.error }, step.endedAt);
      continue;
    }
    for (const output of script.outputs) record(dep, { type: "output", output }, step.endedAt);
    record(dep, { type: "step", stepId: step.id, status: "done" }, step.endedAt);
  }
  const end = dep.endedAt ?? dep.createdAt;
  for (const step of dep.steps) if (step.status === "skipped") record(dep, { type: "step", stepId: step.id, status: "skipped" }, end);
  if (dep.status === "rolled_back") record(dep, { type: "status", status: "rolling_back" }, end);
  if (isTerminal(dep.status)) record(dep, { type: "status", status: dep.status }, end);
}

/**
 * Replays everything so far, in order, then follows live. `onDone` fires once
 * the deployment is terminal — straight after the replay for one that already
 * finished. Returns an unsubscribe function.
 */
export function subscribe(deploymentId: string, onEvent: (event: DeploymentEvent) => void, onDone?: () => void): () => void {
  let open = true;
  let cursor = 0;
  let pump: () => void = () => {};
  const close = () => {
    open = false;
    listeners.get(deploymentId)?.delete(pump);
  };
  pump = () => {
    if (!open) return;
    const dep = db().deployments.find((d) => d.id === deploymentId);
    if (!dep) {
      close();
      onDone?.();
      return;
    }
    const stream = eventsOf(dep);
    while (open && cursor < stream.length) onEvent(clone(stream[cursor++]!));
    if (open && isTerminal(dep.status)) {
      close();
      onDone?.();
    }
  };
  if (!listeners.has(deploymentId)) listeners.set(deploymentId, new Set());
  listeners.get(deploymentId)!.add(pump);
  // Never call back synchronously: the caller has not stored the unsubscribe yet.
  setTimeout(pump, 60);
  return close;
}

/** Calls back once, when the deployment reaches a terminal status. */
export function whenSettled(deploymentId: string, callback: (deployment: Deployment) => void): void {
  const dep = db().deployments.find((d) => d.id === deploymentId);
  if (dep && isTerminal(dep.status)) {
    callback(dep);
    return;
  }
  settled.set(deploymentId, [...(settled.get(deploymentId) ?? []), callback]);
}

/* -------------------------------- mutations ------------------------------- */

function setStatus(dep: Deployment, status: DeploymentStatus): void {
  eventsOf(dep); // history is reconstructed from the record as it was, before it changes
  dep.status = status;
  const now = nowIso();
  if (status === "applying" && !dep.startedAt) dep.startedAt = now;
  if (isTerminal(status)) dep.endedAt = now;
  record(dep, { type: "status", status }, now);
}

function setStep(dep: Deployment, stepId: string, status: StepStatus, error?: string): void {
  const step = dep.steps.find((s) => s.id === stepId);
  if (!step) return;
  eventsOf(dep);
  const now = nowIso();
  step.status = status;
  if (status === "running") step.startedAt = now;
  if (status === "done" || status === "failed") step.endedAt = now;
  if (error) step.error = error;
  record(dep, { type: "step", stepId, status, ...(error ? { error } : {}) }, now);
}

/** A new deployment record for bringing `env` to `revision`. Nothing runs until `start`. */
export function createDeployment(input: {
  env: Environment;
  revision: Revision;
  actor: Deployment["actor"];
  changeSummary: string;
  estCostDeltaUsd: number;
  awaitingApproval: boolean;
  id: string;
}): Deployment {
  const { env, revision } = input;
  const s = db();
  const previous = s.revisions.find((r) => r.id === env.deployedRevisionId);
  const dep: Deployment = {
    id: input.id,
    projectId: env.projectId,
    environmentId: env.id,
    revisionId: revision.id,
    status: "planning",
    steps: planSteps(env, revision.manifest, previous?.manifest).map((p, i) => ({ id: `${input.id}_s${i + 1}`, seq: i + 1, phase: p.phase, title: p.title, targetId: p.targetId, status: "pending" as const, detail: p.detail })),
    outputs: [],
    changeSummary: input.changeSummary,
    estCostDeltaUsd: input.estCostDeltaUsd,
    actor: input.actor,
    createdAt: nowIso(),
    previousRevisionId: previous?.id,
  };
  s.deployments.push(dep);
  s.events[dep.id] = [];
  env.activeDeploymentId = dep.id;
  record(dep, { type: "status", status: "planning" }, dep.createdAt);
  if (input.awaitingApproval) setStatus(dep, "awaiting_approval");
  else start(dep.id);
  notify(dep.id);
  return dep;
}

/** Plays the deployment out. Called at creation, or on approval for one that was waiting. */
export function start(deploymentId: string): void {
  const dep = deploymentOf(deploymentId);
  const env = environmentOf(dep.environmentId);
  const revision = revisionOf(dep.revisionId);
  const previous = db().revisions.find((r) => r.id === dep.previousRevisionId);
  const planned = planSteps(env, revision.manifest, previous?.manifest);

  // Pace the sandbox's own step estimates into a 12–18 second run.
  const raw = planned.reduce((sum, p) => sum + p.estMs, 0);
  const scale = Math.min(18_000, Math.max(12_000, raw)) / Math.max(1, raw);

  const script: { at: number; run: () => void }[] = [];
  let t = dep.status === "awaiting_approval" ? 350 : 800;
  script.push({ at: t, run: () => setStatus(dep, "applying") });
  let verifying = false;
  dep.steps.forEach((step, i) => {
    const duration = Math.round((planned[i]?.estMs ?? 1200) * scale);
    const { lines, outputs } = scriptFor(dep, step, env, revision);
    const begin = t;
    script.push({
      at: begin,
      run: () => {
        if (step.phase === "verify" && !verifying) {
          verifying = true;
          setStatus(dep, "verifying");
        }
        setStep(dep, step.id, "running");
      },
    });
    lines.forEach(([line, stream]: ScriptLine, n) =>
      script.push({ at: begin + Math.round((duration * (n + 1)) / (lines.length + 1)), run: () => record(dep, { type: "log", stepId: step.id, line, stream }) }),
    );
    t = begin + duration;
    script.push({
      at: t,
      run: () => {
        for (const output of outputs) {
          dep.outputs.push(output);
          record(dep, { type: "output", output });
        }
        setStep(dep, step.id, "done");
      },
    });
  });
  script.push({ at: t + 250, run: () => finish(dep, env, revision) });

  let index = 0;
  let last = 0;
  const next = (): void => {
    const item = script[index];
    if (!item) {
      timers.delete(dep.id);
      return;
    }
    timers.set(
      dep.id,
      setTimeout(() => {
        index += 1;
        last = item.at;
        if (isTerminal(dep.status)) return; // cancelled while the timer was pending
        item.run();
        notify(dep.id);
        next();
      }, Math.max(0, item.at - last)),
    );
  };
  next();
}

function finish(dep: Deployment, env: Environment, revision: Revision): void {
  const s = db();
  setStatus(dep, "succeeded");
  env.deployedRevisionId = revision.id;
  if (env.activeDeploymentId === dep.id) env.activeDeploymentId = undefined;
  for (const r of s.revisions) if (r.projectId === env.projectId) r.deployedTo = (r.deployedTo ?? []).filter((id) => id !== env.id);
  revision.deployedTo = [...(revision.deployedTo ?? []), env.id];

  // A fresh release replaces whatever was unhealthy, and the alert watching it resolves.
  const services = revision.manifest.services.filter((x) => x.ownership === "managed").length;
  if (s.degraded[env.id]) delete s.degraded[env.id];
  for (const event of s.alertEvents) {
    if (event.environmentId !== env.id || event.resolvedAt) continue;
    const rule = s.alertRules.find((r) => r.id === event.ruleId);
    if (rule?.kind !== "health_degraded" && rule?.kind !== "deploy_failed") continue;
    event.resolvedAt = dep.endedAt;
    event.resolvedReason = rule.kind === "health_degraded" ? `All ${services} managed service${services === 1 ? "" : "s"} in ${env.name} are healthy after r${revision.number}.` : `The newest deployment to ${env.name} succeeded.`;
    audit({ actor: SYSTEM, actionId: "alerts.resolve", summary: event.resolvedReason, projectId: env.projectId, environmentId: env.id, input: { eventId: event.id } });
  }

  audit({
    actor: SYSTEM,
    actionId: "deploy.finish",
    summary: `Revision ${revision.number} is live in ${env.name} (simulated).`,
    projectId: env.projectId,
    environmentId: env.id,
    input: { deploymentId: dep.id },
  });
  settle(dep);
}

function settle(dep: Deployment): void {
  const waiting = settled.get(dep.id) ?? [];
  settled.delete(dep.id);
  for (const callback of waiting) callback(dep);
}

/** Stops a deployment that has not finished: cancelled, the remaining steps skipped. */
export function cancel(deploymentId: string, reason: "cancelled" | "rejected" = "cancelled", note?: string): void {
  const dep = deploymentOf(deploymentId);
  if (isTerminal(dep.status))
    throw new ZenithError(`This deployment already ${dep.status === "succeeded" ? "finished" : `ended as ${dep.status.replace("_", " ")}`}, so there is nothing to cancel.`, 409, "To undo a finished deployment, roll the environment back to an earlier revision.");
  const env = environmentOf(dep.environmentId);
  const revision = revisionOf(dep.revisionId);
  const timer = timers.get(dep.id);
  if (timer) clearTimeout(timer);
  timers.delete(dep.id);

  const done = dep.steps.filter((s) => s.status === "done").length;
  for (const step of dep.steps) if (step.status === "pending" || step.status === "running") setStep(dep, step.id, "skipped");
  setStatus(dep, "cancelled");
  if (env.activeDeploymentId === dep.id) env.activeDeploymentId = undefined;
  audit({
    actionId: reason === "rejected" ? "deploy.reject" : "deploy.cancel",
    summary:
      reason === "rejected"
        ? `Rejected revision ${revision.number} for ${env.name}${note ? ` — ${note}` : ""}. Nothing was applied.`
        : `Deployment cancelled after ${done} completed step(s). ${env.name} still runs what it ran before.`,
    projectId: projectOf(dep.projectId).id,
    environmentId: env.id,
    input: { deploymentId: dep.id },
  });
  notify(dep.id);
  settle(dep);
}
