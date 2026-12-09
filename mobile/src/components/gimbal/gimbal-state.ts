/**
 * Gimbal's presentation contract.
 *
 * Exactly five workflow states come from typed application state, never from
 * assistant prose. Everything else is a neutral lifecycle presentation: it has
 * its own honest label and must never borrow Verified's success accent,
 * checkmark or acknowledgement motion.
 */
import type { LucideIcon } from "lucide-react-native";
import { Ban, Check, CircleStop, ClipboardList, Compass, Flag, FlaskConical, Orbit, Pause, Route } from "lucide-react-native";

import type { StatusTone } from "@/components/ui";
import type { GimbalNeutral, GimbalState, NavigatorRun } from "@/lib/types";

export type GimbalPresentation = GimbalState | GimbalNeutral;

export interface GimbalInfo {
  /** the status wording shown next to the character */
  label: string;
  /** one calm sentence that says what the state does and does not claim */
  description: string;
  icon: LucideIcon;
  tone: StatusTone;
  /** true for the five workflow states, false for neutral lifecycle presentations */
  workflow: boolean;
}

/** Label, icon, accent, pose and motion all read the same presentation. */
export const GIMBAL_PRESENTATION: Record<GimbalPresentation, GimbalInfo> = {
  planning: {
    label: "Planning",
    description: "Reviewing the system and preparing a typed plan. Nothing is being deployed.",
    icon: Route,
    tone: "nav",
    workflow: true,
  },
  awaiting_approval: {
    label: "Awaiting your approval",
    description: "The plan is ready for review. Nothing runs until you approve it.",
    icon: Pause,
    tone: "warn",
    workflow: true,
  },
  applying: {
    label: "Applying",
    description: "Approved typed actions are running. The result is not yet verified.",
    icon: Orbit,
    tone: "info",
    workflow: true,
  },
  verified: {
    label: "Verified",
    description: "The completed result was checked against authoritative provider evidence.",
    icon: Check,
    tone: "ok",
    workflow: true,
  },
  blocked: {
    label: "Blocked",
    description: "A dependency, failed step or missing detail needs attention before the plan can proceed.",
    icon: CircleStop,
    tone: "err",
    workflow: true,
  },
  ready: {
    label: "Ready",
    description: "Give Navigator an outcome to prepare a plan. No run is active.",
    icon: Compass,
    tone: "neutral",
    workflow: false,
  },
  plan_complete: {
    label: "Plan complete",
    description: "The plan was prepared. No provider changes were applied or verified.",
    icon: ClipboardList,
    tone: "neutral",
    workflow: false,
  },
  completed: {
    label: "Completed",
    description: "The recorded steps completed. Provider verification is not available; inspect the recorded results.",
    icon: Flag,
    tone: "neutral",
    workflow: false,
  },
  simulation_complete: {
    label: "Simulation complete",
    description: "The simulation finished. Live provider state has not been verified.",
    icon: FlaskConical,
    tone: "neutral",
    workflow: false,
  },
  cancelled: {
    label: "Cancelled",
    description: "The run was cancelled. Completed steps may remain applied; inspect the recorded results.",
    icon: Ban,
    tone: "neutral",
    workflow: false,
  },
};

/** The status-axis tone for a presentation. Neutral lifecycle states are always `neutral`. */
export function gimbalTone(state: GimbalPresentation): StatusTone {
  return GIMBAL_PRESENTATION[state].tone;
}

/** Planning and inspection read the system; running them is not applying a plan. */
const READ_ONLY_ACTIONS = new Set(["deploy.plan", "ops.investigate"]);

/** Only structured, non-simulated provider evidence recorded for this run authorises Verified. */
function hasProviderEvidence(run: NavigatorRun): boolean {
  const evidence = run.verification;
  if (!evidence) return false;
  const checkedAt = Date.parse(evidence.checkedAt);
  return (
    evidence.scope === "run" &&
    evidence.source === "provider" &&
    evidence.status === "passed" &&
    evidence.simulated === false &&
    evidence.evidenceRef.trim().length > 0 &&
    Number.isFinite(checkedAt) &&
    checkedAt >= Date.parse(run.createdAt)
  );
}

/**
 * Maps a run to its presentation. Product signals select it; goal, summary and
 * model wording never do. `verified` needs a fully applied run with passed,
 * non-simulated provider evidence — anything short of that stays neutral.
 */
export function gimbalStateForRun(run: NavigatorRun | undefined): GimbalPresentation {
  if (!run) return "ready";
  if (run.status === "planning") return "planning";
  if (run.status === "cancelled") return "cancelled";
  if (run.status === "failed") return "blocked";

  const steps = run.steps;
  if (run.status === "executing") {
    const active = steps.find((step) => step.status === "running");
    const readOnlyRun = steps.length > 0 && steps.every((step) => READ_ONLY_ACTIONS.has(step.actionId));
    return readOnlyRun || (active !== undefined && READ_ONLY_ACTIONS.has(active.actionId)) ? "planning" : "applying";
  }

  if (steps.some((step) => step.status === "failed" || step.status === "skipped") || run.verification?.status === "failed") return "blocked";
  if (run.status === "awaiting_approval") return "awaiting_approval";

  // status is "done" from here on
  const done = steps.filter((step) => step.status === "done").length;
  // A run that ended with some steps never carried out did not finish what it planned.
  if (done > 0 && done < steps.length) return "blocked";
  if (done > 0 && steps.some((step) => !READ_ONLY_ACTIONS.has(step.actionId)) && hasProviderEvidence(run)) return "verified";
  if (run.verification?.simulated === true) return "simulation_complete";
  const planOnly = done === 0 || steps.every((step) => step.actionId === "deploy.plan");
  return planOnly ? "plan_complete" : "completed";
}
