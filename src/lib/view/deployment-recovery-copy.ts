import type { Deployment, Environment } from "@/lib/domain/types";
import type { RetryEligibilityCode } from "./retry-eligibility";
import { reviewRecordId } from "./overview-record-scope";

const revisionNumber = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n > 0;

export type StoppedReleaseRecord =
  | { state: "environment-unavailable" | "no-release" | "revision-unavailable"; label: string; number?: undefined }
  | { state: "recorded"; label: string; number: number };

/** Project payloads supply scoped RevisionMeta rows (no row-level projectId). Full Revision
 * rows can also be supplied; a conflicting scope, duplicate or corrupt pointer stays unknown.
 * This is a record in Zenith, not proof of public serving, rollback or provider cleanup. */
export function stoppedReleaseRecord(
  deployment: Pick<Deployment, "projectId" | "environmentId">,
  environment: Pick<Environment, "id" | "projectId" | "deployedRevisionId"> | null | undefined,
  records?: { projectId: string; revisions: readonly { id: string; number: number; projectId?: string }[] },
): StoppedReleaseRecord {
  if (!reviewRecordId(deployment.projectId) || !reviewRecordId(deployment.environmentId) ||
    !environment || environment.projectId !== deployment.projectId || environment.id !== deployment.environmentId ||
    (records && records.projectId !== deployment.projectId))
    return { state: "environment-unavailable", label: "Environment unavailable" };
  const pointer = environment.deployedRevisionId;
  if (pointer == null) return { state: "no-release", label: "No release recorded" };
  const unavailable = { state: "revision-unavailable", label: "Recorded revision unavailable" } as const;
  if (!reviewRecordId(pointer) || !Array.isArray(records?.revisions)) return unavailable;
  const found = records.revisions.filter((row) => row && row.id === pointer);
  if (found.length !== 1) return unavailable;
  const row = found[0];
  if ((row.projectId !== undefined && row.projectId !== deployment.projectId) || !revisionNumber(row.number))
    return unavailable;
  return { state: "recorded", label: `Recorded revision ${row.number}`, number: row.number };
}

type RetryLine = readonly [title: string, detail: string];
const text = {
  eligible: ["Exact retry available", "Starts a new local Sandbox run of the saved revision, not your current draft."],
  "scope-mismatch": ["Retry unavailable here", "Open the attempt in its original workspace and environment."],
  "editor-required": ["Editor access required", "Ask a workspace editor to review this attempt."],
  "unsupported-target": ["Exact retry unavailable", "Exact retry requires a healthy local Sandbox."],
  "target-unrecorded": ["Original target not recorded", "The attempt cannot be retried without a record of its original target."],
  "target-changed": ["Deployment target changed", "The current target no longer matches this attempt’s original Sandbox."],
  "not-stopped": ["Attempt cannot be retried", "Only a failed or cancelled attempt can be retried."],
  "newer-attempt": ["A newer attempt exists", "Open the latest attempt before choosing a recovery action."],
  "active-attempt": ["Another attempt is active", "Wait for the active attempt to finish, then check again."],
  "baseline-changed": ["Recorded release changed", "The environment’s release record no longer matches this attempt’s starting point."],
  "production-approval": ["Production approval required", "This environment requires a separate approval before an exact retry."],
  "revision-unavailable": ["Saved revision unavailable", "Exact retry needs the original saved revision."],
  "revision-unsupported": ["Saved revision unsupported", "The local Sandbox cannot run every part of this saved revision."],
  "revision-invalid": ["Saved revision needs repair", "Review the current draft to correct the configuration. Exact retry won’t change the saved revision."],
  "baseline-unavailable": ["Recorded baseline unavailable", "The current recorded revision is unavailable for comparison."],
  "stateful-deletion": ["Stateful deletion blocked", "This retry would remove protected stateful resources. Review the current draft instead."],
  "review-changed": ["Retry review changed", "Check eligibility again before reviewing this retry."],
  checking: ["Checking exact retry", "Checking whether this saved revision can be retried."],
  stale: ["Retry check is out of date", "Refresh eligibility before reviewing a retry."],
  unavailable: ["Exact retry not confirmed", "Retry eligibility could not be confirmed."],
} satisfies Record<RetryEligibilityCode | "checking" | "stale" | "unavailable", RetryLine>;

/** Display only, never a permission or prerequisite check. Unknown server text, raw reasons and
 * identifiers do not cross this boundary. Eligibility is granted separately by the caller. */
export function recoveryRetryCopy(code: unknown, revision?: number) {
  const normalized = code === "ready" ? "eligible" : code === "role_required" ? "editor-required" : code;
  const key = typeof normalized === "string" && Object.hasOwn(text, normalized) ?
    normalized as keyof typeof text : "unavailable";
  const [title, detail] = text[key];
  return { title, detail, actionLabel: revisionNumber(revision) ?
    `Review retry of revision ${revision}` : "Review retry of recorded revision" };
}

/** The read state takes precedence over a previous/partial reason. Only an explicitly successful,
 * matching positive can be described as eligible; the caller still gates its control separately. */
export function stoppedRetryReason(read: { state: string; reason?: unknown }, revision?: number): string {
  const { state, reason } = read;
  if (state === "eligible" && (reason === undefined || reason === "eligible")) return recoveryRetryCopy("eligible", revision).detail;
  if (state === "blocked" && typeof reason === "string" && reason !== "eligible" &&
    reason !== "ready" && reason !== "checking" && reason !== "stale")
    return recoveryRetryCopy(reason, revision).detail;
  return recoveryRetryCopy(state === "checking" || state === "stale" ? state : "unavailable", revision).detail;
}
