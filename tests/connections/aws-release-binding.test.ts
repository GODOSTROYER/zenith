/** Real PGlite store, stored check results written directly: what a reviewed release may still deploy to. No AWS call is involved. */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { PlatformDbHandle } from "@/lib/controlplane/db";
import type { AwsConnectionConfig } from "@/lib/credentials/types";
import { awsBetaTargetPolicy } from "@/lib/beta/aws-policy";
import { openPlatformDb, repos } from "@/lib/controlplane/db";
import { recordAwsCheck } from "@/lib/connections/aws-checks";
import { recheckAwsRelease, reviewAwsRelease, type AwsReleaseScope } from "@/lib/connections/aws-release-binding";
import { AWS_TRUST_CHECK_VERSION } from "@/lib/credentials/aws/trust-refusal";
import { AWS_DEPLOY_CHECK_VERSION } from "@/lib/credentials/aws/deploy-permissions";
import { deployPermissionsPassed } from "../credentials/helpers";

const WS = "ws-1", ACCOUNT = "333333333333";
const policy = { region: "us-east-1", controlPlaneAccountId: "111111111111", managedWorkloadAccountId: "222222222222", managedTargetId: "operator-target" };
const awsConfig = (over: Partial<AwsConnectionConfig> = {}): AwsConnectionConfig => ({
  provider: "aws", mode: "aws_assume_role", accountId: ACCOUNT, region: "us-east-1", externalId: "zenith-0123456789abcdef",
  observeRoleArn: `arn:aws:iam::${ACCOUNT}:role/ZenithObserveRole`, deployRoleArn: `arn:aws:iam::${ACCOUNT}:role/ZenithDeployRole`, ...over,
} as AwsConnectionConfig);

let sql: PlatformDbHandle;
beforeAll(async () => { sql = await openPlatformDb({ kind: "pglite" }); }, 60_000);
afterAll(async () => { await sql?.close(); });

const prove = async (id: string, config: AwsConnectionConfig, workspaceId = WS) => {
  await recordAwsCheck(sql, { workspaceId, connectionId: id, config, kind: "trust", outcome: "passed", checkVersion: AWS_TRUST_CHECK_VERSION });
  await recordAwsCheck(sql, { workspaceId, connectionId: id, config, kind: "deploy_permissions", outcome: "passed", checkVersion: AWS_DEPLOY_CHECK_VERSION, policyVersion: deployPermissionsPassed.policyVersion, detail: { ...deployPermissionsPassed }, ttlSec: 3600 });
};
const connect = async (config = awsConfig(), workspaceId = WS, legacyConnectionId?: string) => {
  const c = await repos.connections.create(sql, { workspaceId, config, createdBy: "u1", ...(legacyConnectionId ? { legacyConnectionId } : {}) });
  await repos.connections.recordVerification(sql, { workspaceId, id: c.id, ok: true });
  await prove(c.id, config, workspaceId);
  return c.id;
};
const rotate = async (id: string, to: AwsConnectionConfig) => {
  const r = (await repos.connectionRotations.stage(sql, { workspaceId: WS, connectionId: id, candidateConfig: to, createdBy: "u1" }))!;
  await repos.connectionRotations.recordCandidateVerification(sql, { workspaceId: WS, id: r.id, ok: true, detail: "ok" });
  expect((await repos.connectionRotations.promote(sql, { workspaceId: WS, id: r.id, actorId: "u1" })).ok).toBe(true);
  await prove(id, to);
};

let scope: AwsReleaseScope;
beforeEach(async () => { scope = { workspaceId: WS, projectId: "p1", environmentId: `env-${randomUUID()}`, connectionId: await connect(), region: "us-east-1" }; });
const review = async (s = scope, options: object = {}) => {
  const r = await reviewAwsRelease(sql, s, { policy, ...options });
  if (!r.ok) throw new Error(`${r.reason}: ${r.message}`);
  return r.reviewed;
};
/** what is persisted with the review and read back at dispatch */
const stored = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

describe("a release is bound to one exact AWS target", () => {
  it("records account, region, connection and version at review, and accepts the same at dispatch", async () => {
    const reviewed = await review();
    expect(reviewed).toEqual({ kind: "customer-owned", workspaceId: WS, projectId: "p1", environmentId: scope.environmentId, accountId: ACCOUNT, region: "us-east-1", connectionId: scope.connectionId, bindingVersion: 1 });
    expect(await recheckAwsRelease(sql, scope, stored(reviewed), { policy })).toMatchObject({ ok: true, reviewed });
    // Reviewing or checking again without a change keeps the version.
    expect((await review()).bindingVersion).toBe(1);
  });

  it("resolves the product connection id to the platform connection it extends", async () => {
    const id = await connect(awsConfig(), WS, "product-1");
    const viaProduct = { ...scope, connectionId: "product-1" };
    const reviewed = await review(viaProduct);
    expect(reviewed).toMatchObject({ connectionId: id });
    expect(await recheckAwsRelease(sql, viaProduct, stored(reviewed), { policy })).toMatchObject({ ok: true });
    // A second live connection for the same product connection makes the target ambiguous.
    await connect(awsConfig(), WS, "product-1");
    expect(await recheckAwsRelease(sql, viaProduct, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "binding_unavailable" });
  });

  it("refuses after the access was rotated, even back to the reviewed values", async () => {
    const reviewed = await review();
    const next = awsConfig({ deployRoleArn: `arn:aws:iam::${ACCOUNT}:role/ZenithDeployRole-v2` });
    await rotate(scope.connectionId, next);
    await rotate(scope.connectionId, awsConfig());
    expect(await recheckAwsRelease(sql, scope, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "binding_mismatch", message: expect.stringMatching(/changed after review/) });
    expect((await review()).bindingVersion).toBe(2);
  });

  it("refuses another connection, account or environment region than the reviewed one", async () => {
    const reviewed = await review();
    const twin = await connect();
    expect(await recheckAwsRelease(sql, { ...scope, connectionId: twin }, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "binding_mismatch" });
    const account = "444444444444";
    const elsewhere = await connect(awsConfig({ accountId: account, observeRoleArn: `arn:aws:iam::${account}:role/O`, deployRoleArn: `arn:aws:iam::${account}:role/D` }));
    expect(await recheckAwsRelease(sql, { ...scope, connectionId: elsewhere }, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "binding_mismatch" });
    expect(await recheckAwsRelease(sql, { ...scope, region: "eu-west-1" }, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "region_not_enabled" });
    // Pointing the environment back does not revive the old review: the version moved on.
    expect(await recheckAwsRelease(sql, scope, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "binding_mismatch" });
  });

  it("refuses a review for another environment, project or workspace", async () => {
    const reviewed = await review();
    const other = { ...scope, environmentId: `env-${randomUUID()}` };
    await review(other);
    expect(await recheckAwsRelease(sql, other, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "scope_mismatch" });
    expect(await recheckAwsRelease(sql, { ...scope, projectId: "p2" }, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "scope_mismatch" });
    expect(await recheckAwsRelease(sql, { ...scope, workspaceId: "ws-2" }, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "not_found" });
  });

  it.each<[string, unknown]>([["missing", undefined], ["empty", {}], ["with an extra field", "extra"], ["with a guessed version", "version"]])("refuses a stored review that is %s", async (_name, value) => {
    const reviewed = await review();
    const input = value === "extra" ? { ...reviewed, note: "x" } : value === "version" ? { ...reviewed, bindingVersion: 7 } : value;
    expect((await recheckAwsRelease(sql, scope, input, { policy })).ok).toBe(false);
  });

  it("refuses a connection that is revoked, unproven or checked too long ago", async () => {
    const reviewed = await review();
    expect(await recheckAwsRelease(sql, scope, stored(reviewed), { policy, now: new Date(Date.now() + 2 * 3600_000) })).toMatchObject({ ok: false, reason: "permissions_expired" });
    await recordAwsCheck(sql, { workspaceId: WS, connectionId: scope.connectionId, config: awsConfig(), kind: "trust", outcome: "failed", checkVersion: AWS_TRUST_CHECK_VERSION });
    expect(await recheckAwsRelease(sql, scope, stored(reviewed), { policy })).toMatchObject({ ok: false, reason: "trust_unproven" });
    await repos.connections.revokeAudited(sql, { workspaceId: WS, id: scope.connectionId, actorId: "u1" });
    expect((await recheckAwsRelease(sql, scope, stored(reviewed), { policy })).ok).toBe(false);
    expect((await reviewAwsRelease(sql, scope, { policy })).ok).toBe(false);
  });

  it("neither binds nor dispatches to an account that belongs to another workspace", async () => {
    const reviewed = await review();
    const holder = (workspaceId: string) => sql.query("update platform.aws_account_claims set workspace_id = $1 where account_id = $2", [workspaceId, ACCOUNT]);
    await holder("ws-elsewhere");
    try {
      const recheck = await recheckAwsRelease(sql, scope, stored(reviewed), { policy });
      const fresh = await reviewAwsRelease(sql, { ...scope, environmentId: `env-${randomUUID()}` }, { policy });
      for (const answer of [recheck, fresh]) expect(answer).toMatchObject({ ok: false, reason: "account_unavailable", message: expect.not.stringContaining("ws-elsewhere") });
    } finally { await holder(WS); }
    expect(await recheckAwsRelease(sql, scope, stored(reviewed), { policy })).toMatchObject({ ok: true });
  });

  it("lets several environments of one workspace share its account", async () => {
    const other = { ...scope, environmentId: `env-${randomUUID()}`, connectionId: await connect() };
    expect((await review()).accountId).toBe(ACCOUNT);
    expect((await review(other)).accountId).toBe(ACCOUNT);
  });

  it("refuses Zenith's own accounts and any region the operator did not enable", async () => {
    expect(await reviewAwsRelease(sql, scope, { policy: { ...policy, controlPlaneAccountId: ACCOUNT } })).toMatchObject({ ok: false, reason: "account_not_allowed" });
    expect(await reviewAwsRelease(sql, scope, { policy: { ...policy, managedWorkloadAccountId: ACCOUNT } })).toMatchObject({ ok: false, reason: "account_not_allowed" });
    expect(await reviewAwsRelease(sql, { ...scope, region: "eu-west-1" }, { policy })).toMatchObject({ ok: false, reason: "region_not_enabled" });
    expect(await reviewAwsRelease(sql, scope, { policy: awsBetaTargetPolicy({}) })).toMatchObject({ ok: false, reason: "invalid_policy" });
  });

  it("reviews and rechecks a customer account when managed hosting is not configured", async () => {
    const settings = { ZENITH_BETA_AWS_REGION: policy.region, ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID: policy.controlPlaneAccountId, ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID: "", ZENITH_BETA_AWS_MANAGED_TARGET_ID: " " };
    const customerOnly = awsBetaTargetPolicy(settings);
    const target = await reviewAwsRelease(sql, scope, { policy: customerOnly });
    expect(target).toMatchObject({ ok: true });
    if (target.ok) expect(await recheckAwsRelease(sql, scope, stored(target.reviewed), { policy: customerOnly })).toMatchObject({ ok: true });
    expect(await reviewAwsRelease(sql, scope, { policy: awsBetaTargetPolicy({ ...settings, ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID: ACCOUNT }) })).toMatchObject({ ok: false, reason: "account_not_allowed" });
    for (const half of [{ ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID: "222222222222" }, { ZENITH_BETA_AWS_MANAGED_TARGET_ID: "operator-target" }]) {
      expect(await reviewAwsRelease(sql, scope, { policy: awsBetaTargetPolicy({ ...settings, ...half }) })).toMatchObject({ ok: false, reason: "invalid_policy" });
    }
  });

  it("gives concurrent reviews of one change the same version", async () => {
    await review();
    const moved = { ...scope, connectionId: await connect() };
    const versions = await Promise.all([review(moved), review(moved), review(moved)]);
    expect(versions.map((v) => v.bindingVersion)).toEqual([2, 2, 2]);
  });
});

it("reads the target policy from operator configuration only", () => {
  expect(awsBetaTargetPolicy({ ZENITH_BETA_AWS_REGION: " us-east-1 ", ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID: "111111111111", ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID: "222222222222", ZENITH_BETA_AWS_MANAGED_TARGET_ID: "operator-target" })).toEqual(policy);
});
