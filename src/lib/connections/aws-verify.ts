/**
 * One verification for AWS connections, used by the verify action and by rotation candidates: the observe role, then the
 * deploy role when there is one. Each must be usable by this connection AND refuse every other (see
 * `credentials/aws/trust-refusal.ts`). The result is stored against the exact config that was tested, so it never carries
 * over to a different role, account, region or external id. The deploy step also reads what the role may do; that is
 * stored separately and decides only whether the connection may deploy (`aws-readiness.ts`).
 */
import type { AwsConnectionConfig } from "@/lib/credentials/types";
import type { Sql } from "@/lib/controlplane/types";
import { AWS_DEPLOY_CHECK_TTL_SEC, AWS_DEPLOY_CHECK_VERSION, deployPermissionProblem, type DeployPermissionReport } from "@/lib/credentials/aws/deploy-permissions";
import { AWS_TRUST_CHECK_VERSION } from "@/lib/credentials/aws/trust-refusal";
import { recordAwsCheck } from "./aws-checks";

interface Verifier {
  verifyConnection(id: string, opts: { workspaceId: string; role?: "observe" | "deploy" }): Promise<{ ok: boolean; detail: string; accountId?: string; permissions?: DeployPermissionReport }>;
}

export interface AwsRoleVerification {
  ok: boolean;
  detail: string;
  /** roles that were tested and passed or failed, in order */
  roles: ("observe" | "deploy")[];
  /** what the deploy role may do; absent when it was not reached */
  permissions?: DeployPermissionReport;
}
/** Why a usable, exclusive connection still cannot deploy; undefined when it can (or has no deploy role to check). */
export function deployBlocker(result: AwsRoleVerification): string | undefined {
  if (!result.ok || !result.roles.includes("deploy")) return undefined;
  return result.permissions ? deployPermissionProblem(result.permissions) : "Zenith could not check what the deploy role may do. Verify again in a few minutes.";
}

export async function verifyAwsRoles(broker: Verifier, target: { workspaceId: string; id: string; config: AwsConnectionConfig }): Promise<AwsRoleVerification> {
  const observe = await broker.verifyConnection(target.id, { workspaceId: target.workspaceId, role: "observe" });
  if (!observe.ok) return { ok: false, detail: `Observe role: ${observe.detail}`.slice(0, 900), roles: ["observe"] };
  // A connection with no deploy role (observe-only) skips that step.
  if (typeof target.config.deployRoleArn !== "string" || target.config.deployRoleArn === "") return { ok: true, detail: observe.detail.slice(0, 900), roles: ["observe"] };
  const deploy = await broker.verifyConnection(target.id, { workspaceId: target.workspaceId, role: "deploy" });
  return { ok: deploy.ok, detail: (deploy.ok ? `${observe.detail} ${deploy.detail}` : `Deploy role: ${deploy.detail}`).slice(0, 900), roles: ["observe", "deploy"], ...(deploy.ok && deploy.permissions ? { permissions: deploy.permissions } : {}) };
}

/** Call in the same transaction as the connection's own verification record. */
export async function recordAwsVerification(sql: Sql, target: { workspaceId: string; id: string; config: AwsConnectionConfig }, result: AwsRoleVerification): Promise<void> {
  await recordAwsCheck(sql, { workspaceId: target.workspaceId, connectionId: target.id, config: target.config, kind: "trust",
    outcome: result.ok ? "passed" : "failed", checkVersion: AWS_TRUST_CHECK_VERSION, detail: { roles: result.roles } });
  const p = result.permissions;
  // No row means unknown, so a run that never reached the deploy role leaves the earlier permission result to expire.
  if (p) await recordAwsCheck(sql, { workspaceId: target.workspaceId, connectionId: target.id, config: target.config, kind: "deploy_permissions",
    outcome: p.outcome, checkVersion: AWS_DEPLOY_CHECK_VERSION, policyVersion: p.policyVersion, detail: { ...p }, ttlSec: AWS_DEPLOY_CHECK_TTL_SEC });
}
