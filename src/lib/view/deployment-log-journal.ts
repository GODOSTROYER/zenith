import type { DeploymentStatus, StepStatus } from "@/lib/domain/types";
import type { SignalUnavailable } from "./project-views-signals";

export type DeploymentLogView = "deployment" | "build";
export type DeploymentLogOrigin = "workflow-journal" | "engine-journal";

export interface DeploymentJournalLine {
  seq: number;
  ts: string;
  stepId: string;
  stream: "info" | "provider";
  line: string;
  /** which service's build wrote it, when several builds share a deployment */
  service?: string;
}

/**
 * Whether the provider's own build output is in this journal.
 *   not-collected  no provider build is recorded for this deployment
 *   collecting     the build is running, or its last lines are still arriving
 *   collected      everything Zenith keeps of it is here
 *   unavailable    it could not be read; `reason` says why, and lines already copied stay
 */
export type ProviderOutputState = "not-collected" | "collecting" | "collected" | "unavailable";
export interface ProviderOutput { state: ProviderOutputState; reason?: SignalUnavailable }

export const DEPLOYMENT_LOG_LIMIT = 100;

export interface DeploymentLogSnapshot {
  deploymentId: string;
  view: DeploymentLogView;
  origin: DeploymentLogOrigin;
  providerOutput: ProviderOutputState;
  /** what stands between the reader and the build output, or null */
  providerReason: SignalUnavailable | null;
  runStatus: DeploymentStatus;
  buildStep: StepStatus | null;
  /** Older lines, or local journal bytes outside the bounded read, may be missing. */
  limited: boolean;
  /** pass as `before` for the lines ahead of these; null when there are none */
  older: number | null;
  lines: DeploymentJournalLine[];
}
