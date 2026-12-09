/**
 * Navigator vocabulary shared by the tab and the run detail.
 *
 * Everything here reads typed run state. Nothing derives a workflow state from
 * a goal, a summary or any other prose — the presentation comes from
 * `gimbalStateForRun`, and these helpers only add the sentence beside it.
 */
import type { GimbalPresentation } from "@/components/gimbal";
import { titleCase } from "@/lib/format";
import { AUTONOMY_LEVELS, type AutonomyLevel, type NavigatorRun, type NavigatorStep, type Role } from "@/lib/types";

/** `null` is a server with no auth configured, where the local actor is admin. */
export type ViewerRole = Role | null;

export interface RunAccess {
  role: ViewerRole;
  /** undefined until the shell payload has loaded; the server stays the authority */
  autonomy: AutonomyLevel | undefined;
}

/* --------------------------------- runs ---------------------------------- */

export const isLive = (run: NavigatorRun) => run.status === "planning" || run.status === "awaiting_approval" || run.status === "executing";
export const isEnded = (run: NavigatorRun) => !isLive(run);
/** A run can be stopped once it has a plan; a run still planning has nothing to stop. */
export const isCancellable = (run: NavigatorRun) => run.status === "awaiting_approval" || run.status === "executing";

export function newestFirst(runs: NavigatorRun[]): NavigatorRun[] {
  return [...runs].sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/** Steps whose action id starts with `_` are the planner's notes (blocked, unparsed) and can never run. */
export const isExecutable = (step: NavigatorStep) => !step.actionId.startsWith("_");

export function stepProgress(run: NavigatorRun): { done: number; total: number; started: boolean } {
  const done = run.steps.filter((step) => step.status === "done").length;
  const started = run.steps.some((step) => step.status !== "proposed" && step.status !== "skipped");
  return { done, total: run.steps.length, started };
}

/**
 * The steps that can be approved right now. Normally the proposed steps the
 * plan flagged; if a run is waiting and flagged none, the next proposed step
 * is the one it is waiting on.
 */
export function approvableSteps(run: NavigatorRun): NavigatorStep[] {
  if (run.status !== "awaiting_approval") return [];
  const proposed = run.steps.filter((step) => step.status === "proposed" && isExecutable(step));
  const flagged = proposed.filter((step) => step.needsApproval);
  return flagged.length > 0 ? flagged : proposed.slice(0, 1);
}

/** True when this step's deployment was checked against the sandbox, not a real provider. */
export function isSimulatedStep(run: NavigatorRun, step: NavigatorStep): boolean {
  const evidence = run.verification;
  if (!evidence?.simulated || !step.deploymentId || step.status !== "done") return false;
  return !evidence.checks || evidence.checks.some((check) => check.deploymentId === step.deploymentId);
}

/* ------------------------------ status copy ------------------------------ */

/** The sentence under the status label. Keyed on the typed presentation and typed run fields only. */
export function describeRun(state: GimbalPresentation, run: NavigatorRun | undefined): string {
  if (run?.verificationPending && state !== "blocked")
    return "Checking the completed deployment against the provider. Waiting for evidence before confirming the result.";
  switch (state) {
    case "ready":
      return "Give the Navigator an outcome and it prepares a plan. No run is active.";
    case "planning": {
      // A run of read-only actions (planning, inspection) is still planning while it executes.
      const index = run ? run.steps.findIndex((step) => step.status === "running") : -1;
      return run && index >= 0
        ? `Reviewing step ${index + 1} of ${run.steps.length}: ${run.steps[index].title}.`
        : "Reviewing the system and preparing a typed plan. Nothing is being deployed.";
    }
    case "awaiting_approval": {
      const next = run ? approvableSteps(run)[0] : undefined;
      return next ? `Waiting for your approval: ${next.title}.` : "The plan is ready for review. Execution waits for your approval.";
    }
    case "applying": {
      const index = run ? run.steps.findIndex((step) => step.status === "running") : -1;
      return run && index >= 0
        ? `Applying step ${index + 1} of ${run.steps.length}: ${run.steps[index].title}.`
        : "Approved typed actions are running. The result is not yet verified.";
    }
    case "verified":
      return run?.verificationNote ?? "The completed result was checked against authoritative provider evidence.";
    case "blocked": {
      if (run?.verification?.status === "failed") return run.verificationNote ?? "Provider verification failed. Inspect the recorded checks.";
      const failed = run?.steps.find((step) => step.status === "failed" || !isExecutable(step));
      if (failed) return `${failed.title}: ${failed.error ?? failed.rationale}`;
      return run?.summary ?? "A dependency, failed step or missing detail needs attention before the plan can proceed.";
    }
    case "cancelled":
      return "The run was cancelled. Completed steps may remain applied; inspect the recorded results.";
    case "simulation_complete":
      return "The simulation finished. Live provider state has not been verified.";
    case "plan_complete":
      return "The plan was prepared. No provider changes were applied or verified.";
    case "completed":
      if (run?.verification?.status === "failed") return run.verificationNote ?? "Provider verification failed. Inspect the recorded checks.";
      return run?.verificationNote ?? "The recorded steps completed. Provider verification is not available; inspect the recorded results.";
  }
}

/** A step's own status word. Done is neutral: only the run's provider evidence may say Verified. */
export function stepStatus(run: NavigatorRun, step: NavigatorStep): { label: string; tone: "mute" | "faint" | "ghost" | "warn" | "err" | "info" } {
  switch (step.status) {
    case "running":
      return { label: "Running", tone: "info" };
    case "done":
      return { label: "Done", tone: "mute" };
    case "failed":
      return { label: "Failed", tone: "err" };
    case "skipped":
      return { label: "Not run", tone: "ghost" };
    case "proposed":
      if (!isExecutable(step)) return { label: "Cannot run", tone: "warn" };
      if (isEnded(run)) return { label: "Not run", tone: "ghost" };
      if (approvableSteps(run).some((candidate) => candidate.id === step.id)) return { label: "Needs approval", tone: "warn" };
      return { label: "Proposed", tone: "faint" };
  }
}

/* --------------------------------- access -------------------------------- */

const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2 };

export const roleReaches = (role: ViewerRole, needed: Role) => role === null || RANK[role] >= RANK[needed];

/** Why a goal cannot be turned into a plan right now. Undefined when it can. */
export function planBlock(access: RunAccess): string | undefined {
  if (access.role === "viewer") return "Viewers can read runs but cannot ask the Navigator to plan changes. Ask a workspace admin for the editor role.";
  if (access.autonomy === "observe")
    return "Autonomy is set to observe: the Navigator explains and suggests, and never plans. Raise the dial to plan and it will turn goals into steps you can read.";
  return undefined;
}

/** Why this step cannot be approved by this person at this autonomy level. Undefined when it can. */
export function approveBlock(step: NavigatorStep, access: RunAccess): string | undefined {
  if (access.role === "viewer") return "Viewers cannot approve steps. Ask a workspace admin for the editor role.";
  if (step.requiredRole && !roleReaches(access.role, step.requiredRole))
    return `This step needs the ${step.requiredRole} role and you are ${access.role}. The Navigator runs with your permissions, not its own.`;
  if (access.autonomy === "observe" || access.autonomy === "plan")
    return `Autonomy is set to ${access.autonomy}: the Navigator prepares but never executes. Raise the dial to approve to run this step.`;
  return undefined;
}

export function cancelBlock(access: RunAccess): string | undefined {
  return access.role === "viewer" ? "Viewers cannot cancel runs. Ask a workspace admin for the editor role." : undefined;
}

/* -------------------------------- autonomy ------------------------------- */

export const autonomyIndex = (level: AutonomyLevel) => AUTONOMY_LEVELS.indexOf(level);
export const autonomyLabel = (level: AutonomyLevel) => titleCase(level);

/** One honest line per notch: the rule the executor enforces, not a softer version of it. */
export const AUTONOMY_MEANING: Record<AutonomyLevel, string> = {
  observe: "Advisory only. Explains and suggests; never plans, never executes.",
  plan: "Prepares plans you can read. Never executes.",
  approve: "Executes each step, but only after your explicit approval.",
  bounded: "Executes low-risk actions automatically inside policy. Asks for the rest.",
  autonomous: "Full autonomy inside your budgets, environments and risk limits.",
};

/** What raising the dial hands over. Only the two self-executing levels ask first. */
export const AUTONOMY_HANDOVER: Partial<Record<AutonomyLevel, string>> = {
  bounded: "The Navigator will execute low-risk actions without asking. Everything else still waits for approval.",
  autonomous: "The Navigator will execute whole plans without asking, inside your budgets, environments and risk limits.",
};
