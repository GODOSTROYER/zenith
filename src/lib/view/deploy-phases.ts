/**
 * The design's three deployment steps over the engine's four phases.
 *
 * Reads `Deployment.status`, `Deployment.steps[]` (`phase`, `status`,
 * `startedAt`, `endedAt`, `error`, `title`), `Deployment.previousRevisionId`,
 * and `Environment.deployedRevisionId`. The mapping (map `deploy-recovery.md`):
 * `prepare` → Build, `provision` + `release` → Deploy, `verify` → Verify.
 * Engine phases are not renamed — this is a read-side roll-up only.
 */
import type { Deployment, DeploymentStatus, DeploymentStep, Environment } from "@/lib/domain/types";

export type DeployPhaseKey = "build" | "deploy" | "verify";
export type DeployPhaseState = "done" | "active" | "pending" | "failed" | "skipped";

export interface DeployPhase {
  key: DeployPhaseKey;
  /** 1, 2 or 3 — the design's numbered rows */
  index: 1 | 2 | 3;
  /** "Build" | "Deploy" | "Verify" ("Prepare" for group 1 of a rollback) */
  label: string;
  /** design copy for the state: "Prepare the release" → "Release ready"; a failure shows the step's error */
  subtitle: string;
  state: DeployPhaseState;
  /** the state word the row shows when it has no duration: "In progress", "Waiting", "Failed", "Skipped" */
  stateLabel: string;
  /** wall-clock from the first step starting to the last ending; only once the phase finished */
  durationMs?: number;
  /** engine steps folded into this phase, in `seq` order */
  steps: DeploymentStep[];
  /** the first failed step, when the phase failed */
  failedStep?: DeploymentStep;
}

const GROUP: Record<DeploymentStep["phase"], DeployPhaseKey> = {
  prepare: "build",
  provision: "deploy",
  release: "deploy",
  verify: "verify",
};

const COPY: Record<DeployPhaseKey, { label: string; waiting: string; done: string; skipped: string }> = {
  build: { label: "Build", waiting: "Prepare the release", done: "Release ready", skipped: "Not started" },
  deploy: { label: "Deploy", waiting: "Start the new revision", done: "New revision started", skipped: "No new release was started" },
  verify: { label: "Verify", waiting: "Check service health", done: "All health checks passed", skipped: "Health checks did not run" },
};

const STATE_LABEL: Record<DeployPhaseState, string> = {
  done: "Done",
  active: "In progress",
  pending: "Waiting",
  failed: "Failed",
  skipped: "Skipped",
};

const TERMINAL: ReadonlySet<DeploymentStatus> = new Set(["succeeded", "failed", "rolled_back", "cancelled"]);

const at = (iso: string | undefined): number | undefined => {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isFinite(t) ? t : undefined;
};

/** Wall-clock span of finished steps; undefined while any step still moves. */
export function stepsDurationMs(steps: readonly DeploymentStep[]): number | undefined {
  if (steps.some((s) => s.status === "pending" || s.status === "running")) return undefined;
  const starts = steps.map((s) => at(s.startedAt)).filter((n): n is number => n !== undefined);
  const ends = steps.map((s) => at(s.endedAt)).filter((n): n is number => n !== undefined);
  if (starts.length === 0 || ends.length === 0) return undefined;
  const span = Math.max(...ends) - Math.min(...starts);
  return span >= 0 ? span : undefined;
}

function phaseState(steps: readonly DeploymentStep[], status: DeploymentStatus): DeployPhaseState {
  const terminal = TERMINAL.has(status);
  if (steps.some((s) => s.status === "failed")) return "failed";
  if (steps.length === 0) return terminal ? (status === "succeeded" ? "done" : "skipped") : "pending";
  if (steps.every((s) => s.status === "skipped")) return "skipped";
  if (steps.every((s) => s.status === "done" || s.status === "skipped")) return "done";
  if (steps.some((s) => s.status === "running")) return terminal ? (status === "failed" ? "failed" : "skipped") : "active";
  if (steps.every((s) => s.status === "pending")) return terminal ? "skipped" : "pending";
  // some done, some pending: the phase is under way between steps
  return terminal ? (status === "failed" ? "failed" : "skipped") : "active";
}

/**
 * Build / Deploy / Verify with state, duration and the engine steps in each.
 * `opts.rollback` relabels group 1 "Prepare" (a rollback rebuilds nothing).
 */
export function deployPhases(
  deployment: Pick<Deployment, "status" | "steps">,
  opts: { rollback?: boolean } = {}
): DeployPhase[] {
  const sorted = [...deployment.steps].sort((a, b) => a.seq - b.seq);
  return (["build", "deploy", "verify"] as const).map((key, i) => {
    const steps = sorted.filter((s) => GROUP[s.phase] === key);
    const state = phaseState(steps, deployment.status);
    const failedStep = steps.find((s) => s.status === "failed");
    const copy = COPY[key];
    const subtitle =
      state === "done"
        ? copy.done
        : state === "failed"
          ? (failedStep?.error ?? failedStep?.title ?? "Stopped")
          : state === "skipped"
            ? copy.skipped
            : copy.waiting;
    const durationMs = state === "done" || state === "failed" ? stepsDurationMs(steps) : undefined;
    return {
      key,
      index: (i + 1) as 1 | 2 | 3,
      label: key === "build" && opts.rollback ? "Prepare" : copy.label,
      subtitle,
      state,
      stateLabel: STATE_LABEL[state],
      ...(durationMs !== undefined ? { durationMs } : {}),
      steps,
      ...(failedStep ? { failedStep } : {}),
    };
  });
}

/** The "k / 3" counter: the active or failed phase, else the last done one, else 1. */
export function currentPhaseIndex(phases: readonly DeployPhase[]): 1 | 2 | 3 {
  const moving = phases.find((p) => p.state === "active" || p.state === "failed");
  if (moving) return moving.index;
  const done = [...phases].reverse().find((p) => p.state === "done");
  return done?.index ?? 1;
}

/* --------------------------------- outcome -------------------------------- */

export type DeploymentOutcomeKind =
  | "in_progress"
  | "awaiting_approval"
  | "succeeded"
  | "failed"
  | "cancelled"
  | "rolling_back"
  | "rolled_back";

export interface DeploymentOutcome {
  kind: DeploymentOutcomeKind;
  /** page title: "Deployment stopped", "Build failed", "Live"… (the revision number is the caller's) */
  title: string;
  tone: "ok" | "warn" | "err" | "idle" | "running";
  /** which design phase stopped it, when one did */
  failedPhase?: DeployPhaseKey;
  failedStep?: DeploymentStep;
  /** `Deployment.error`, else the failed step's error */
  error?: string;
  /**
   * True when this deployment did not land and the revision it found live is
   * still live — "Revision 2 is still live". Needs the environment; without it
   * the claim is not made (false).
   */
  previousStillLive: boolean;
}

export function deploymentOutcome(
  deployment: Pick<Deployment, "status" | "steps" | "error" | "previousRevisionId" | "revisionId">,
  environment?: Pick<Environment, "deployedRevisionId">
): DeploymentOutcome {
  const phases = deployPhases(deployment);
  const failed = phases.find((p) => p.state === "failed");
  const error = deployment.error ?? failed?.failedStep?.error;
  const previousStillLive =
    deployment.status !== "succeeded" &&
    !!environment?.deployedRevisionId &&
    environment.deployedRevisionId !== deployment.revisionId &&
    environment.deployedRevisionId === deployment.previousRevisionId;
  const base = { previousStillLive, ...(error ? { error } : {}) };
  switch (deployment.status) {
    case "planning":
    case "applying":
    case "verifying":
      return { kind: "in_progress", title: "Deploying", tone: "running", ...base };
    case "awaiting_approval":
      return { kind: "awaiting_approval", title: "Waiting for approval", tone: "warn", ...base };
    case "succeeded":
      return { kind: "succeeded", title: "Live", tone: "ok", ...base };
    case "cancelled":
      return { kind: "cancelled", title: "Deployment cancelled", tone: "idle", ...base };
    case "rolling_back":
      return { kind: "rolling_back", title: "Rolling back", tone: "running", ...base };
    case "rolled_back":
      return { kind: "rolled_back", title: "Rolled back", tone: "warn", ...base };
    case "failed":
      return {
        kind: "failed",
        title: failed?.key === "build" ? "Build failed" : "Deployment stopped",
        tone: "err",
        ...(failed ? { failedPhase: failed.key, failedStep: failed.failedStep } : {}),
        ...base,
      };
  }
}

/** The revision live in an environment, from the payload's revision list. Reads `Environment.deployedRevisionId`. */
export function liveRevision<R extends { id: string; number: number }>(
  environment: Pick<Environment, "deployedRevisionId"> | undefined,
  revisions: readonly R[]
): R | null {
  const id = environment?.deployedRevisionId;
  if (!id) return null;
  return revisions.find((r) => r.id === id) ?? null;
}
