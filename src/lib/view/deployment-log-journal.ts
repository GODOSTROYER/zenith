import type { DeploymentStatus, StepStatus } from "@/lib/domain/types";

export type DeploymentLogView = "deployment" | "build";
export type DeploymentLogOrigin = "workflow-journal" | "engine-journal";

export interface DeploymentJournalLine {
  seq: number;
  ts: string;
  stepId: string;
  stream: "info" | "provider";
  line: string;
}

export const DEPLOYMENT_LOG_LIMIT = 100;

export interface DeploymentLogSnapshot {
  deploymentId: string;
  view: DeploymentLogView;
  origin: DeploymentLogOrigin;
  providerOutput: "not-collected";
  runStatus: DeploymentStatus;
  buildStep: StepStatus | null;
  /** Older lines, or local journal bytes outside the bounded read, may be missing. */
  limited: boolean;
  lines: DeploymentJournalLine[];
}
