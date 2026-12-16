/**
 * Gimbal stubs — slice S10 (Ask Gimbal everywhere: top bar, canvas pill, panel
 * footers, 27 "Ask Gimbal about this alert").
 *
 * Gimbal's engine is Navigator: a goal → typed-action planner that needs a
 * project (`createRunAction(projectId, goal)`), takes no structured context and
 * has no workspace scope; it never answers as a chat model. Opening the panel
 * (`gimbal.open`) is client UI state, not a stub. Assessments live in
 * `incidents.assess`, `deployments.investigate` and `simulation.assess`.
 */
import { writeStub } from "./define";

export interface GimbalScope {
  workspaceId: string;
  projectId?: string;
  environmentId?: string;
  serviceId?: string;
  deploymentId?: string;
  alertId?: string;
}

export type GimbalAnswer =
  | { kind: "run"; runId: string }
  | { kind: "answer"; text: string; basis: "deterministic" | "llm" }
  | { kind: "unavailable"; reason: string };

const ask = writeStub<[input: { scope: GimbalScope; prompt: string }]>({
  id: "gimbal.ask",
  kind: "write",
  summary:
    "Ask Gimbal with structured context (workspace, project, environment, service, deployment, alert): returns a Navigator run for goals, a deterministic answer for questions it can answer from product data (GimbalAnswer), or an honest refusal. Today runs need a project and take goal text only; add a scope parameter and a workspace-level entry. The planner-mode disclosure stays visible.",
  screens: ["01", "05", "17", "18", "19", "21", "23", "26", "27", "35b", "49"],
  replaceWith: "createRunAction(projectId, goal) (src/lib/navigator/server-actions.ts), plannerMode (src/lib/navigator/config.ts)",
  label: "Gimbal can't take questions here yet — open Gimbal in a project to plan a change",
});

export const gimbal = { ask } as const;
