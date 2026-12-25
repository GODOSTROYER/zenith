import { describe, expect, it } from "vitest";
import {
  type AwsBetaScope,
  type AwsBetaTarget,
  type AwsBetaTargetPolicy,
  validateAwsBetaTarget,
} from "../../src/lib/beta/aws-target";

const scope = { workspaceId: "w-1", projectId: "p-1", environmentId: "e-1" } satisfies AwsBetaScope;
const policy = {
  region: "ap-south-1",
  controlPlaneAccountId: "111111111111",
  managedWorkloadAccountId: "222222222222",
  managedTargetId: "test-operator-target",
} satisfies AwsBetaTargetPolicy;

const managed = {
  ...scope,
  kind: "zenith-managed",
  region: policy.region,
  accountId: policy.managedWorkloadAccountId,
  managedTargetId: policy.managedTargetId,
  bindingVersion: 1,
} satisfies AwsBetaTarget;

const customer = {
  ...scope,
  kind: "customer-owned",
  region: policy.region,
  accountId: "033333333333",
  connectionId: "test-connection",
  bindingVersion: 1,
} satisfies AwsBetaTarget;

const active = (target: unknown) => ({ state: "active", target });

function check(input: Parameters<typeof validateAwsBetaTarget>[0] = {}) {
  return validateAwsBetaTarget({ policy, scope, reviewed: managed, binding: active(managed), ...input });
}

describe("private-beta AWS target identity", () => {
  it.each([managed, customer])("matches the independently loaded $kind binding", target => {
    const matched = check({ reviewed: { ...target }, binding: active({ ...target }) });
    expect(matched).toEqual({ ok: true, target });
    if (matched.ok) {
      expect(matched.target).not.toBe(target);
      expect(Object.isFrozen(matched.target)).toBe(true);
    }
  });

  it.each([
    { label: "missing", value: undefined },
    { label: "managed account without a target", value: { ...policy, managedTargetId: undefined } },
    { label: "managed target without an account", value: { ...policy, managedWorkloadAccountId: undefined } },
    { label: "blank managed target", value: { ...policy, managedTargetId: "" } },
    { label: "absent control account", value: { ...policy, controlPlaneAccountId: undefined } },
    { label: "absent control account without managed hosting", value: { region: policy.region } },
    { label: "same operator accounts", value: { ...policy, managedWorkloadAccountId: policy.controlPlaneAccountId } },
    { label: "unsupported region", value: { ...policy, region: "us-gov-west-1" } },
    { label: "all-zero account", value: { ...policy, managedWorkloadAccountId: "000000000000" } },
  ])("refuses $label configuration", ({ value }) => {
    expect(check({ policy: value })).toEqual({ ok: false, reason: "invalid_policy" });
    expect(check({ policy: value, reviewed: customer, binding: active(customer) })).toEqual({ ok: false, reason: "invalid_policy" });
  });

  describe("without managed hosting", () => {
    const customerOnly = { region: policy.region, controlPlaneAccountId: policy.controlPlaneAccountId } satisfies AwsBetaTargetPolicy;

    it.each([customerOnly, { ...customerOnly, managedWorkloadAccountId: undefined, managedTargetId: undefined }])("accepts a customer-owned target", value => {
      expect(check({ policy: value, reviewed: customer, binding: active(customer) })).toEqual({ ok: true, target: customer });
    });

    it("refuses every managed target", () => {
      expect(check({ policy: customerOnly })).toEqual({ ok: false, reason: "managed_target_not_enabled" });
    });

    it("still refuses the control account", () => {
      for (const target of [customer, managed].map(value => ({ ...value, accountId: policy.controlPlaneAccountId }))) {
        expect(check({ policy: customerOnly, reviewed: target, binding: active(target) })).toEqual({ ok: false, reason: "account_not_allowed" });
      }
    });
  });

  it("requires the server's complete scope even when the other two inputs agree", () => {
    expect(check({ scope: { workspaceId: scope.workspaceId } })).toEqual({ ok: false, reason: "invalid_scope" });
  });

  it.each([
    { label: "missing", value: undefined },
    { label: "legacy Zenith Kubernetes target", value: { ...managed, kind: "zenith" } },
    { label: "no explicit ownership", value: { ...managed, kind: undefined } },
    { label: "ambiguous managed/connection refs", value: { ...managed, connectionId: customer.connectionId } },
    { label: "non-string account", value: { ...managed, accountId: Number(managed.accountId) } },
    { label: "unversioned target", value: { ...managed, bindingVersion: undefined } },
  ])("refuses a $label review", ({ value }) => {
    expect(check({ reviewed: value })).toEqual({ ok: false, reason: "invalid_reviewed_target" });
  });

  it.each([
    { label: "missing", value: undefined },
    { label: "incomplete", value: { state: "active" } },
    { label: "unverified", value: { state: "pending_verification", target: managed } },
    { label: "revoked", value: { state: "revoked", target: managed } },
  ])("refuses a $label binding", ({ value }) => {
    expect(check({ binding: value })).toEqual({ ok: false, reason: "binding_unavailable" });
  });

  it.each(["workspaceId", "projectId", "environmentId"] as const)(
    "refuses an out-of-scope %s whether the mismatch is in the review, binding or both",
    key => {
      const mismatch = { ...managed, [key]: "another-scope" };
      for (const [reviewed, target] of [[mismatch, managed], [managed, mismatch], [mismatch, mismatch]]) {
        expect(check({ reviewed, binding: active(target) })).toEqual({ ok: false, reason: "scope_mismatch" });
      }
    },
  );

  it.each([managed, customer])("does not fall back from another region for $kind", target => {
    const moved = { ...target, region: "eu-west-1" };
    expect(check({ reviewed: moved, binding: active(moved) })).toEqual({ ok: false, reason: "region_not_enabled" });
    expect(check({ reviewed: target, binding: active(moved) })).toEqual({ ok: false, reason: "region_not_enabled" });
    expect(check({ reviewed: moved, binding: active(moved), policy: { ...policy, region: moved.region } }).ok).toBe(true);
  });

  it("does not switch ownership lanes even on matching scope, account, region, version and ref spelling", () => {
    const converted = {
      ...customer,
      accountId: managed.accountId,
      connectionId: managed.managedTargetId,
    };
    expect(check({ reviewed: converted, binding: active(managed) })).toEqual({ ok: false, reason: "binding_mismatch" });
  });

  it.each([
    { ...customer, accountId: "444444444444" },
    { ...customer, bindingVersion: customer.bindingVersion + 1 },
    { ...customer, connectionId: "different-connection" },
  ])("refuses a customer binding that changed since review", target => {
    expect(check({ reviewed: customer, binding: active(target) })).toEqual({ ok: false, reason: "binding_mismatch" });
  });

  it.each([
    { ...managed, bindingVersion: managed.bindingVersion + 1 },
    { ...managed, managedTargetId: "different-managed-target" },
  ])("refuses a managed binding that changed since review", target => {
    expect(check({ reviewed: managed, binding: active(target) })).toEqual({ ok: false, reason: "binding_mismatch" });
  });

  it.each([
    { ...managed, accountId: customer.accountId },
    { ...managed, managedTargetId: "other-operator-target" },
  ])("refuses managed routing outside the configured workload target even when the inputs agree", target => {
    expect(check({ reviewed: target, binding: active(target) })).toEqual({ ok: false, reason: "managed_target_not_enabled" });
  });

  it.each([
    { ...customer, accountId: policy.controlPlaneAccountId },
    { ...customer, accountId: policy.managedWorkloadAccountId },
    { ...managed, accountId: policy.controlPlaneAccountId },
  ])("refuses a binding into the wrong account even when the inputs agree", target => {
    expect(check({ reviewed: target, binding: active(target) })).toEqual({ ok: false, reason: "account_not_allowed" });
  });
});
