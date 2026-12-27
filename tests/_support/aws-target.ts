/** An AWS connection as a passed verification leaves it in the platform store, for tests of what happens after it. No AWS call. */
import type { BridgeDeps } from "@/lib/bridge/deps";
import type { PlatformDbHandle } from "@/lib/controlplane/db";
import type { AwsConnectionConfig } from "@/lib/credentials/types";

export const CUSTOMER_ACCOUNT = "333333333333";
/** Operator configuration of the private beta target. */
export const BETA_TARGET_ENV = { ZENITH_BETA_AWS_REGION: "us-east-1", ZENITH_BETA_AWS_CONTROL_ACCOUNT_ID: "111111111111", ZENITH_BETA_AWS_MANAGED_ACCOUNT_ID: "222222222222", ZENITH_BETA_AWS_MANAGED_TARGET_ID: "operator-target" };

export const customerConfig = (accountId = CUSTOMER_ACCOUNT, role = "ZenithDeployRole"): AwsConnectionConfig => ({
  provider: "aws", mode: "aws_assume_role", accountId, region: "us-east-1", externalId: "zenith-0123456789abcdef",
  observeRoleArn: `arn:aws:iam::${accountId}:role/ZenithObserveRole`, deployRoleArn: `arn:aws:iam::${accountId}:role/${role}`,
} as AwsConnectionConfig);

/** Record both checks as passed for this exact config. */
export async function proveConnection(sql: PlatformDbHandle, workspaceId: string, connectionId: string, config: AwsConnectionConfig): Promise<void> {
  const [{ recordAwsCheck }, { AWS_TRUST_CHECK_VERSION }, { AWS_DEPLOY_CHECK_VERSION }, { deployPermissionsPassed }] = await Promise.all([
    import("@/lib/connections/aws-checks"), import("@/lib/credentials/aws/trust-refusal"), import("@/lib/credentials/aws/deploy-permissions"), import("../credentials/helpers")]);
  await recordAwsCheck(sql, { workspaceId, connectionId, config, kind: "trust", outcome: "passed", checkVersion: AWS_TRUST_CHECK_VERSION });
  await recordAwsCheck(sql, { workspaceId, connectionId, config, kind: "deploy_permissions", outcome: "passed", checkVersion: AWS_DEPLOY_CHECK_VERSION, policyVersion: deployPermissionsPassed.policyVersion, detail: { ...deployPermissionsPassed }, ttlSec: 3600 });
}

export async function seedVerifiedConnection(sql: PlatformDbHandle, workspaceId: string, connectionId: string, config = customerConfig()): Promise<void> {
  const { repos } = await import("@/lib/controlplane/db");
  await repos.connections.create(sql, { id: connectionId, workspaceId, config, createdBy: "fixture" });
  await repos.connections.recordVerification(sql, { workspaceId, id: connectionId, ok: true });
  await proveConnection(sql, workspaceId, connectionId, config);
}

/** Stand-ins for tests whose subject is neither the connection's checks nor the release history. */
export const awsAllowed: Pick<BridgeDeps, "awsReadiness" | "rollbackAdmission"> = {
  awsReadiness: async () => ({ ok: true, configDigest: "0".repeat(64), policyVersion: "fixture", checkedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 3_600_000).toISOString() }),
  rollbackAdmission: async () => ({ ok: true }),
};
