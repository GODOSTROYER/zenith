/**
 * May this AWS connection deploy right now? One answer from stored checks, for review, dispatch and the UI.
 *
 * `awsDeployReadiness` is pure: it does no I/O and never calls AWS. Unknown, expired, outdated or belonging to another
 * config all mean no. `loadAwsDeployReadiness` reads the current rows and applies it.
 */
import type { ProviderConnection } from "@/lib/credentials/types";
import type { Sql } from "@/lib/controlplane/types";
import { AWS_DEPLOY_CHECK_VERSION, DEPLOY_REQUIREMENTS_DIGEST, deployPermissionProblem, type DeployPermissionReport } from "@/lib/credentials/aws/deploy-permissions";
import { COMPILER_RESOURCE_ACTIONS } from "@/lib/credentials/aws/compiler-actions";
import { actionMatches } from "@/lib/credentials/aws/least-privilege";
import { connectionConfigDigest, getAwsCheck, trustCheckPasses, type AwsConnectionCheck } from "./aws-checks";

export type AwsDeployBlock =
  | "not_found"
  | "not_aws"
  | "revoked"
  | "not_verified"
  /** jobs run with the runner's own identity, which Zenith cannot check */
  | "runner_not_checkable"
  | "no_deploy_role"
  /** the account is not confirmed as this workspace's: one AWS account belongs to one workspace */
  | "account_unavailable"
  | "trust_unproven"
  | "permissions_unknown"
  | "permissions_expired"
  | "permissions_insufficient"
  | "permissions_unreadable"
  | "environment_out_of_scope"
  | "unsupported_resource";

export type AwsDeployReadiness =
  | { ok: true; configDigest: string; policyVersion: string; checkedAt: string; expiresAt: string }
  | { ok: false; reason: AwsDeployBlock; message: string };

export interface AwsDeployReadinessInput {
  connection: Pick<ProviderConnection, "config" | "status" | "revokedAt"> | null;
  /** the AWS account belongs to this connection's workspace (`repos.awsAccounts.usable`) */
  accountUsable: boolean;
  trust: AwsConnectionCheck | null;
  permissions: AwsConnectionCheck | null;
  now: Date;
  /** the plan's OpenTofu resource types; adds the actions of optional features (DNS records) it really uses */
  resourceTypes?: readonly string[];
  /** the environment being deployed; a bootstrap can limit the deploy role to some environments */
  environmentId?: string;
}

const VERIFY = "Verify the connection, then retry.";
const no = (reason: AwsDeployBlock, message: string): AwsDeployReadiness => ({ ok: false, reason, message });
/** IAM StringLike uses the same `*` and `?` as action patterns, but is case-sensitive. */
const tagMatches = (pattern: string, value: string): boolean => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`).test(value);

function reportOf(check: AwsConnectionCheck): DeployPermissionReport | undefined {
  const d = check.detail as Partial<DeployPermissionReport>;
  return Array.isArray(d.missing) && Array.isArray(d.optional) && Array.isArray(d.excessive) && Array.isArray(d.environments) && d.outcome ? (d as DeployPermissionReport) : undefined;
}

export function awsDeployReadiness(input: AwsDeployReadinessInput): AwsDeployReadiness {
  const { connection, trust, permissions, now } = input;
  if (!connection) return no("not_found", "That connection does not exist in this workspace.");
  const { config } = connection;
  if (config.provider !== "aws") return no("not_aws", "This is not an AWS connection.");
  if (connection.status === "revoked" || connection.revokedAt) return no("revoked", "This connection is revoked. Create a new connection.");
  if (config.mode === "runner") return no("runner_not_checkable", "Zenith cannot check the permissions of a runner's own AWS identity.");
  if (connection.status !== "verified") return no("not_verified", `This connection is not verified. ${VERIFY}`);
  if (!config.deployRoleArn) return no("no_deploy_role", "This connection has no deploy role, so it can only read.");
  if (!input.accountUsable) return no("account_unavailable", `This connection's AWS account is not confirmed for this workspace. ${VERIFY}`);
  const configDigest = connectionConfigDigest(config);
  if (!trustCheckPasses(trust) || trust!.configDigest !== configDigest) return no("trust_unproven", `Zenith has not confirmed that this connection's roles refuse other connections. ${VERIFY}`);

  const report = permissions && permissions.kind === "deploy_permissions" && permissions.configDigest === configDigest ? reportOf(permissions) : undefined;
  // A newer Zenith release may need more than the stored check looked for.
  if (!permissions || !report || permissions.checkVersion < AWS_DEPLOY_CHECK_VERSION || report.requirementsDigest !== DEPLOY_REQUIREMENTS_DIGEST) {
    return no("permissions_unknown", `Zenith has not checked what this connection's deploy role may do. ${VERIFY}`);
  }
  if (permissions.outcome === "failed" || report.outcome === "failed") return no("permissions_insufficient", deployPermissionProblem(report) ?? `The deploy role's permissions are not right for a deploy. ${VERIFY}`);
  if (permissions.outcome !== "passed" || report.outcome !== "passed" || !permissions.policyVersion) return no("permissions_unreadable", deployPermissionProblem(report) ?? `Zenith could not read the deploy role's permissions. ${VERIFY}`);
  const checked = Date.parse(permissions.checkedAt);
  const expires = permissions.expiresAt ? Date.parse(permissions.expiresAt) : Number.NaN;
  if (!Number.isFinite(checked) || !Number.isFinite(expires) || !(now.getTime() < expires)) return no("permissions_expired", `The last check of this connection's deploy role is too old. ${VERIFY}`);

  if (input.environmentId !== undefined && !report.environments.every((pattern) => tagMatches(pattern, input.environmentId!))) {
    return no("environment_out_of_scope", `The deploy role is limited to other environments (${report.environments.join(", ")}). Change EnvironmentTagValue in your bootstrap stack, then verify the connection again.`);
  }
  for (const type of new Set(input.resourceTypes ?? [])) {
    if (!type.startsWith("aws_")) continue;
    if (!Object.hasOwn(COMPILER_RESOURCE_ACTIONS, type)) return no("unsupported_resource", `Zenith does not know which permissions ${type} needs.`);
    const lacking = report.optional.filter((o) => o.via.includes(type)).map((o) => o.action);
    if (lacking.length) {
      const dns = lacking.some((a) => actionMatches("route53:*", a)) ? " Add the hosted zone to Route53HostedZoneArns in your bootstrap stack, then verify the connection again." : "";
      return no("permissions_insufficient", `The deploy role is not allowed to do what ${type} needs (${lacking.join(", ")}).${dns}`);
    }
  }
  return { ok: true, configDigest, policyVersion: permissions.policyVersion, checkedAt: permissions.checkedAt, expiresAt: permissions.expiresAt! };
}

/** Current rows, workspace-scoped. Pass a transaction to decide on the same snapshot the caller commits against. */
export async function loadAwsDeployReadiness(sql: Sql, input: { workspaceId: string; connectionId: string; now?: Date; resourceTypes?: readonly string[]; environmentId?: string }): Promise<AwsDeployReadiness> {
  const { repos } = await import("@/lib/controlplane/db");
  const connection = await repos.connections.get(sql, input.workspaceId, input.connectionId);
  const [trust, permissions] = connection ? [await getAwsCheck(sql, connection, "trust"), await getAwsCheck(sql, connection, "deploy_permissions")] : [null, null];
  const accountUsable = connection !== null && await repos.awsAccounts.usable(sql, connection);
  return awsDeployReadiness({ connection, accountUsable, trust, permissions, now: input.now ?? new Date(), resourceTypes: input.resourceTypes, environmentId: input.environmentId });
}
