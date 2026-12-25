/**
 * Which revision wrote a runtime log line, from Zenith's own deployment
 * records. CloudWatch does not know revisions, and during a rollout two run
 * side by side, so the answer is a revision only when exactly one can have
 * been running: after a deployment finished well and before the next began.
 */
import type { Deployment } from "@/lib/domain/types";

type Row = Pick<Deployment, "environmentId" | "revisionId" | "status" | "createdAt" | "startedAt" | "workflowStartedAt" | "endedAt" | "executor">;
const startOf = (d: Row): number | undefined => {
  // A workflow deployment that never started its workflow never touched the environment.
  const at = d.executor === "workflow" ? d.workflowStartedAt : d.startedAt ?? d.createdAt;
  return at ? Date.parse(at) : undefined;
};

/** When the live revision's own deployment began; its logs cannot be older. */
export function revisionStart(deployments: readonly Row[], environmentId: string, revisionId: string): number | undefined {
  const starts = deployments.filter((d) => d.environmentId === environmentId && d.revisionId === revisionId && d.status === "succeeded")
    .sort((a, b) => Date.parse(b.endedAt ?? b.createdAt) - Date.parse(a.endedAt ?? a.createdAt));
  const newest = starts[0];
  return newest ? startOf(newest) ?? Date.parse(newest.createdAt) : undefined;
}

export function revisionAt(deployments: readonly Row[], environmentId: string, at: number): string | null {
  let last: { ended: number; row: Row } | undefined;
  for (const row of deployments) {
    if (row.environmentId !== environmentId) continue;
    const started = startOf(row);
    if (started === undefined || started > at) continue;
    const ended = row.endedAt ? Date.parse(row.endedAt) : undefined;
    if (ended === undefined || ended > at) return null;
    if (!last || ended > last.ended) last = { ended, row };
  }
  return last?.row.status === "succeeded" ? last.row.revisionId : null;
}
