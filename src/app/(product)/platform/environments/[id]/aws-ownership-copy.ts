export type SavedAwsOwner = "customer-owned" | "zenith-managed";
export type AwsOwnershipCopy = Readonly<{heading: string; detail: string; handoff?: string}>;

export function savedAwsHostLabel(owner?: SavedAwsOwner | null): string {
  return owner === "customer-owned" ? "Your AWS account" : owner === "zenith-managed" ? "Zenith-managed AWS" : "Not confirmed";
}

const record = "Ask a Zenith operator to record a time-limited review for this workspace, project, environment and selected AWS connection.";
const renew = "Ask a Zenith operator to renew the review for this environment, its selected AWS connection and region.";
const fix = "Ask a Zenith operator to reconcile the saved review with this environment’s current AWS connection.";
const notices: Readonly<Record<string, AwsOwnershipCopy>> = {
  idle: {heading: "Review not checked", detail: "Read the saved ownership review. This does not contact AWS."},
  checking: {heading: "Reading saved review", detail: "No AWS call is made."},
  failed: {heading: "Review could not be read", detail: "Try reloading the saved review. Its status is unknown."},
  denied: {heading: "Ownership review unavailable", detail: "Ask a workspace administrator about access to this environment."},
  "access-unavailable": {heading: "Ownership review unavailable", detail: "Ask a workspace administrator about access to this environment."},
  stale: {heading: "Review needs refreshing", detail: "Recheck the saved evidence before relying on the previous result."},
  expired: {heading: "Ownership review expired", detail: "The saved review has passed its expiry. Rechecking alone cannot renew it.", handoff: renew},
  choose_aws_ownership: {heading: "No AWS hosting mode saved", detail: "An AWS hosting mode isn’t recorded for this environment.", handoff: "Ask a workspace administrator to review the saved environment target."},
  current_ownership_evidence_required: {heading: "Ownership review needed", detail: "No current review matches this environment and its selected AWS connection.", handoff: record},
  ownership_evidence_unavailable: {heading: "Review records unavailable", detail: "The saved records could not be read. This is not a finding that the review is missing.", handoff: "If a later recheck still fails, ask a Zenith operator to check access to the ownership records."},
  ambiguous_ownership_evidence: {heading: "Conflicting ownership reviews", detail: "More than one current review applies.", handoff: "Ask a Zenith operator to reconcile the reviews for this environment and AWS connection."},
  identity_only_not_deployable: {heading: "Saved ownership matches", detail: "The recorded identities agree. AWS permissions, runtime and deployment were not tested."},
  managed_aws_runtime_not_bound: {heading: "Managed AWS account not confirmed", detail: "A managed runtime setting does not establish a Zenith-operated AWS account.", handoff: "Ask a Zenith operator to confirm the managed workload account and its review."},
  managed_target_not_enabled: {heading: "Managed AWS target unavailable", detail: "The recorded account is not enabled as a Zenith-managed AWS target.", handoff: "A Zenith operator must confirm an eligible workload account. This page cannot enable one."},
  explicit_aws_region_required: {heading: "AWS region not confirmed", detail: "The saved target needs an AWS region that matches this environment.", handoff: "Ask a workspace administrator to check the target and region in environment settings."},
  verified_aws_connection_required: {heading: "AWS connection needs review", detail: "A matching verified connection is not on record for this region.", handoff: "Ask a workspace administrator to check the selected account in workspace cloud connections."},
  invalid_policy: {heading: "Ownership policy needs review", detail: "The saved policy could not establish ownership.", handoff: "Ask a Zenith operator to review the workload account policy."},
  invalid_scope: {heading: "Review scope incomplete", detail: "The evidence doesn’t identify this workspace, project and environment.", handoff: record},
  invalid_reviewed_target: {heading: "Reviewed target not confirmed", detail: "The target in the saved review is missing or incomplete.", handoff: fix},
  scope_mismatch: {heading: "Review scope differs", detail: "The ownership records do not refer to the same workspace, project and environment.", handoff: fix},
  binding_mismatch: {heading: "Connection review differs", detail: "The reviewed connection does not match the saved binding.", handoff: fix},
  environment_binding_mismatch: {heading: "Environment target differs", detail: "The reviewed target and this environment’s saved connection disagree.", handoff: fix},
  binding_unavailable: {heading: "Connection record unavailable", detail: "The saved connection binding could not establish an AWS target.", handoff: fix},
  region_not_enabled: {heading: "Region not approved", detail: "The saved region is outside this beta’s ownership policy.", handoff: "Ask a Zenith operator which regions are approved for this environment."},
  account_not_allowed: {heading: "Workload account not approved", detail: "The saved AWS account is not permitted for this hosting mode.", handoff: "Ask a Zenith operator to confirm an approved workload account."},
};
const unconfirmed: AwsOwnershipCopy = {heading: "Ownership not confirmed", detail: "The saved evidence did not establish an ownership match."};

/** Only allowlisted language enters the screen. Never interpolate an arbitrary reason, account identifier or provider diagnostic. */
export function awsOwnershipCopy(reason: string, owner?: SavedAwsOwner | null): AwsOwnershipCopy {
  if (reason === "identity_only_not_deployable" && owner !== "customer-owned" && owner !== "zenith-managed") return unconfirmed;
  return Object.hasOwn(notices, reason) ? notices[reason]! : unconfirmed;
}
