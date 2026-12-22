import { buildProjectHref } from "@/components/shell/use-project-href";

/**
 * Runtime logs select an environment and a *revision number*, never a run id.
 * If the revision is outside the loaded snapshot window, open the exact run's
 * recorded events instead of silently showing the current revision's logs.
 * Metrics covers the current environment; it has no historic-deployment filter.
 */
export function releaseLinks(slug: string, environmentId: string, deploymentId: string, revision?: number) {
  const env = environmentId;
  const runLog = buildProjectHref(slug, `deploys/${encodeURIComponent(deploymentId)}`, {env,view:"details",section:"log"}) + "#deployment-log";
  const hasRevision = revision !== undefined && Number.isSafeInteger(revision) && revision > 0;
  return {
    details: buildProjectHref(slug, `deploys/${encodeURIComponent(deploymentId)}`, { env, view: "details" }),
    recovery: buildProjectHref(slug, `deploys/${encodeURIComponent(deploymentId)}`, { env, view:"details", section:"recovery" }) + "#deployment-recovery",
    returnToSummary: buildProjectHref(slug, `deploys/${encodeURIComponent(deploymentId)}`, { env, view:"details", section:"summary" }) + "#deployment-summary",
    runLog,
    journal: runLog,
    logs: hasRevision ? buildProjectHref(slug, "logs", { env, revision: String(revision) }) : runLog,
    logsLabel: hasRevision ? "View revision logs" : "Open recorded run journal",
    metrics: buildProjectHref(slug, "metrics", { env }),
  };
}
