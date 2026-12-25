import { z } from "zod";
import { AWS_CONNECTION_REGIONS } from "../aws-bootstrap-input";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/);
const accountId = z.string().length(12).regex(/^[0-9]+$/).refine(value => value !== "000000000000");
const region = z.enum(AWS_CONNECTION_REGIONS);

const scopeSchema = z.strictObject({
  workspaceId: id,
  projectId: id,
  environmentId: id,
});
const policySchema = z.strictObject({
  region,
  controlPlaneAccountId: accountId,
  // Managed hosting is optional: both or neither. Without them every managed target is refused.
  managedWorkloadAccountId: accountId.optional(),
  managedTargetId: id.optional(),
}).refine(policy => (policy.managedWorkloadAccountId === undefined) === (policy.managedTargetId === undefined))
  .refine(policy => policy.managedWorkloadAccountId !== policy.controlPlaneAccountId);
const targetFields = {
  ...scopeSchema.shape,
  accountId,
  region,
  // The binding owner must advance this on every authorization or target change.
  bindingVersion: z.number().int().positive(),
};
const targetSchema = z.discriminatedUnion("kind", [
  z.strictObject({ ...targetFields, kind: z.literal("zenith-managed"), managedTargetId: id }),
  z.strictObject({ ...targetFields, kind: z.literal("customer-owned"), connectionId: id }),
]);
const bindingSchema = z.strictObject({ state: z.literal("active"), target: targetSchema });

export type AwsBetaScope = z.infer<typeof scopeSchema>;
export type AwsBetaTargetPolicy = z.infer<typeof policySchema>;
export type AwsBetaTarget = z.infer<typeof targetSchema>;
export type ActiveAwsBetaTargetBinding = z.infer<typeof bindingSchema>;

export type AwsBetaTargetFailure =
  | "invalid_policy"
  | "invalid_scope"
  | "invalid_reviewed_target"
  | "binding_unavailable"
  | "scope_mismatch"
  | "region_not_enabled"
  | "binding_mismatch"
  | "account_not_allowed"
  | "managed_target_not_enabled";

export type AwsBetaTargetMatch =
  | { ok: true; target: Readonly<AwsBetaTarget> }
  | { ok: false; reason: AwsBetaTargetFailure };

function sameScope(a: AwsBetaScope, b: AwsBetaScope): boolean {
  return a.workspaceId === b.workspaceId && a.projectId === b.projectId && a.environmentId === b.environmentId;
}

function deny(reason: AwsBetaTargetFailure): AwsBetaTargetMatch {
  return { ok: false, reason };
}

/**
 * Offline target identity check, not a provider adapter, deploy gate or IAM check.
 *
 * Policy and scope must be server-owned. Supply the exact target from the
 * persisted review and an independently loaded, current binding for the
 * authorized scope. A caller must only project an active customer binding
 * from a verified, unrevoked connection and an active managed binding from
 * operator-controlled configuration. Do not accept either binding from a
 * request or synthesize it from the reviewed target. This function has no
 * credentials or provider I/O and cannot make a held deployment dispatchable.
 */
export function validateAwsBetaTarget(input: Readonly<{
  policy?: unknown;
  scope?: unknown;
  reviewed?: unknown;
  binding?: unknown;
}>): AwsBetaTargetMatch {
  const policy = policySchema.safeParse(input.policy);
  if (!policy.success) return deny("invalid_policy");
  const scope = scopeSchema.safeParse(input.scope);
  if (!scope.success) return deny("invalid_scope");

  const reviewed = targetSchema.safeParse(input.reviewed);
  if (!reviewed.success) return deny("invalid_reviewed_target");

  const binding = bindingSchema.safeParse(input.binding);
  if (!binding.success) return deny("binding_unavailable");

  const target = binding.data.target;
  if (!sameScope(reviewed.data, scope.data) || !sameScope(target, scope.data)) return deny("scope_mismatch");

  // One explicitly configured commercial region in the private beta. No fallback.
  if (reviewed.data.region !== policy.data.region || target.region !== policy.data.region) {
    return deny("region_not_enabled");
  }
  if (reviewed.data.accountId !== target.accountId || reviewed.data.bindingVersion !== target.bindingVersion) {
    return deny("binding_mismatch");
  }
  // Disallow a customer binding into either operator account, even if
  // the selected connection and persisted review agree on that account.
  if (target.accountId === policy.data.controlPlaneAccountId ||
      (target.kind === "customer-owned" && target.accountId === policy.data.managedWorkloadAccountId)) {
    return deny("account_not_allowed");
  }
  if (target.kind === "zenith-managed") {
    if (reviewed.data.kind !== "zenith-managed" || reviewed.data.managedTargetId !== target.managedTargetId) {
      return deny("binding_mismatch");
    }
    if (policy.data.managedWorkloadAccountId === undefined ||
        target.accountId !== policy.data.managedWorkloadAccountId || target.managedTargetId !== policy.data.managedTargetId) {
      return deny("managed_target_not_enabled");
    }
  } else if (reviewed.data.kind !== "customer-owned" || reviewed.data.connectionId !== target.connectionId) {
    return deny("binding_mismatch");
  }

  return { ok: true, target: Object.freeze(target) };
}
