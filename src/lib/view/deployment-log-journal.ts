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
  providerReason?: SignalUnavailable | null;
  runStatus: DeploymentStatus;
  buildStep: StepStatus | null;
  /** Older lines, or local journal bytes outside the bounded read, may be missing. */
  limited: boolean;
  /** pass as `before` for the lines ahead of these; null when there are none */
  older?: number | null;
  lines: DeploymentJournalLine[];
}

/** One sentence on whether the provider's build output is in this journal. */
export function providerOutputNote(s: Pick<DeploymentLogSnapshot, "providerOutput" | "providerReason">): string {
  const why = s.providerReason ? `${s.providerReason.message} ${s.providerReason.fix}` : "";
  switch (s.providerOutput) {
    case "collecting": return why || "Build output is still arriving.";
    case "collected": return "Build output is included. Secrets of a known form are masked, but a secret in another form can still show.";
    case "unavailable": return why || "Build output could not be read.";
    case "not-collected": return "These are Zenith's own notes. No cloud build output is recorded for this deployment.";
  }
}

/**
 * Add a newer snapshot to the lines on screen. If more lines arrived than one snapshot holds, there would be a hole
 * between the two, so the view starts again from the snapshot instead of hiding it.
 */
export function mergeJournal(shown: { lines: DeploymentJournalLine[]; older: number | null }, next: { lines: DeploymentJournalLine[]; older?: number | null }): { lines: DeploymentJournalLine[]; older: number | null } {
  const newest = shown.lines.at(-1)?.seq, first = next.lines[0]?.seq;
  if (newest === undefined || first === undefined || (first > newest + 1 && next.older)) return { lines: next.lines, older: next.older ?? null };
  const all = new Map([...shown.lines, ...next.lines].map((l) => [l.seq, l]));
  return { lines: [...all.values()].sort((a, b) => a.seq - b.seq), older: shown.older };
}
