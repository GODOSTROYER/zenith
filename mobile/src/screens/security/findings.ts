/**
 * Sorting, filtering and wording for security findings. A finding is the
 * scanner's reading of the project's configuration — not a live vulnerability
 * scan — and the copy built here never claims more than that.
 */
import type { StatusTone } from "@/components/ui";
import { plural } from "@/lib/format";
import { pickEnvironment, sortEnvironments } from "@/lib/selection";
import type { Environment, Risk, SecurityFinding } from "@/lib/types";

export type FindingFilter = "open" | "pending" | "resolved" | "all";
type FindingStatus = SecurityFinding["status"];

const SEVERITY_RANK: Record<Risk, number> = { high: 0, medium: 1, low: 2 };
const STATUS_RANK: Record<FindingStatus, number> = { open: 0, fixed_pending_deploy: 1, resolved: 2, dismissed: 3 };

export const SEVERITY_LABEL: Record<Risk, string> = { high: "High", medium: "Medium", low: "Low" };
export const severityTone = (severity: Risk): StatusTone => (severity === "high" ? "err" : severity === "medium" ? "warn" : "neutral");

export const STATUS_LABEL: Record<FindingStatus, string> = {
  open: "Open",
  fixed_pending_deploy: "Fixed, pending deploy",
  resolved: "Resolved",
  dismissed: "Dismissed",
};
/** A fix that is planned but not applied is a proposed change, so it takes the signal tone — never `ok` until it is deployed. */
export const statusTone = (status: FindingStatus): StatusTone => (status === "fixed_pending_deploy" ? "signal" : status === "resolved" ? "ok" : "neutral");

export function matchesFilter(finding: SecurityFinding, filter: FindingFilter): boolean {
  if (filter === "all") return true;
  if (filter === "open") return finding.status === "open";
  if (filter === "pending") return finding.status === "fixed_pending_deploy";
  return finding.status === "resolved" || finding.status === "dismissed";
}

/** What still needs someone first, then most severe, then newest. */
export function sortFindings(findings: SecurityFinding[]): SecurityFinding[] {
  return [...findings].sort(
    (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

/** The posture sentence: "2 open findings, 1 high" · "3 open findings, none high" · "No open findings." */
export function postureSentence(open: SecurityFinding[]): string {
  if (open.length === 0) return "No open findings.";
  const high = open.filter((finding) => finding.severity === "high").length;
  return `${plural(open.length, "open finding")}, ${high === 0 ? "none" : high} high`;
}

/** The line under the posture sentence: what the count leaves out. */
export function postureDetail(openCount: number, pendingCount: number): string {
  if (pendingCount > 0) {
    const waiting = pendingCount === 1 ? "fix is in the working manifest and waiting" : "fixes are in the working manifest and waiting";
    return openCount > 0 ? `${pendingCount} more ${waiting} on a deploy.` : `${pendingCount} ${waiting} on a deploy. The running environment still has the problem until then.`;
  }
  return openCount > 0 ? "From a scan of this project’s configuration, most severe first." : "The configuration scanner has nothing outstanding for this project.";
}

/**
 * Where "Review plan" goes for a finding: its own environment when it has one,
 * else the first environment with undeployed changes, else the default one.
 */
export function reviewEnvironment(finding: SecurityFinding, environments: Environment[], pendingChanges: Record<string, number>): Environment | undefined {
  return (
    environments.find((env) => env.id === finding.environmentId) ??
    sortEnvironments(environments).find((env) => (pendingChanges[env.id] ?? 0) > 0) ??
    pickEnvironment(environments)
  );
}

/** "api", "api and worker", "api, worker and cron" */
export function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
