/**
 * Binds a reviewed release to one exact AWS target: workspace, project, environment, account, region, connection and
 * binding version.
 *
 *  - `reviewAwsRelease` runs when a release is reviewed. Persist `reviewed` with the review, unchanged.
 *  - `recheckAwsRelease` runs right before dispatch, with that stored value. Any change since the review refuses it.
 *
 * Both load the connection and the binding from the platform store, require the connection to be able to deploy now
 * (`awsDeployReadiness`), and compare with `validateAwsBetaTarget`. Neither calls AWS, and neither starts a deploy: a pass
 * is a precondition, not an authorization.
 *
 * `scope` must come from the server's current environment record, never from a request or from the stored review.
 */
import type { Sql } from "@/lib/controlplane/types";
import type { AwsConnectionConfig, ProviderConnection } from "@/lib/credentials/types";
import { digest } from "@/lib/controlplane/digest";
import { awsBetaTargetPolicy } from "@/lib/beta/aws-policy";
import { validateAwsBetaTarget, type AwsBetaTarget, type AwsBetaTargetFailure } from "@/lib/beta/aws-target";
import { connectionConfigDigest } from "./aws-checks";
import { loadAwsDeployReadiness, type AwsDeployBlock } from "./aws-readiness";

export interface AwsReleaseScope {
  workspaceId: string;
  projectId: string;
  environmentId: string;
  /** the environment's current connection: the product connection id or the platform one */
  connectionId: string;
  /** the environment's current region, where its resources are created */
  region: string;
}

export interface AwsReleaseOptions {
  /** the plan's OpenTofu resource types, when known */
  resourceTypes?: readonly string[];
  now?: Date;
  /** defaults to operator configuration; pass one only in tests */
  policy?: unknown;
}

export type AwsReleaseRefusal = AwsDeployBlock | AwsBetaTargetFailure;
export type AwsReleaseCheck =
  | { ok: true; reviewed: Readonly<AwsBetaTarget>; policyVersion: string; expiresAt: string }
  | { ok: false; reason: AwsReleaseRefusal; message: string };

const CHANGED = "The AWS account, region, connection or its access changed after review. Review the release again.";
const MESSAGES: Record<AwsBetaTargetFailure, string> = {
  invalid_policy: "This installation has no valid AWS deployment target configuration. Ask your Zenith operator to set it.",
  invalid_scope: "This environment cannot be bound to an AWS target.",
  invalid_reviewed_target: "This release was reviewed without an AWS target. Review it again.",
  binding_unavailable: "This environment has no single usable AWS connection. Choose one, then review the release again.",
  scope_mismatch: "This review belongs to another environment. Review the release again.",
  region_not_enabled: "This environment's AWS region is not available. Choose the enabled region, then review the release again.",
  binding_mismatch: CHANGED,
  account_not_allowed: "This AWS account cannot be used as a customer account.",
  managed_target_not_enabled: "This managed target is not enabled.",
};
const refuse = (reason: AwsBetaTargetFailure): AwsReleaseCheck => ({ ok: false, reason, message: MESSAGES[reason] });

/** The live platform connection behind an environment. A product id that several live connections extend is ambiguous. */
async function resolve(sql: Sql, workspaceId: string, connectionId: string): Promise<{ connection: ProviderConnection } | { missing: AwsReleaseRefusal }> {
  const { repos } = await import("@/lib/controlplane/db");
  const direct = await repos.connections.get(sql, workspaceId, connectionId);
  if (direct) return { connection: direct };
  const extending = (await repos.connections.list(sql, workspaceId)).filter((c) => c.legacyConnectionId === connectionId && !c.revokedAt);
  return extending.length === 1 ? { connection: extending[0] } : { missing: extending.length ? "binding_unavailable" : "not_found" };
}

/** Record where the environment points now and return its version; the version advances when anything differs. */
async function bind(tx: Sql, scope: AwsReleaseScope, connectionId: string): Promise<{ state: "active"; target: AwsBetaTarget } | null> {
  const rows = await tx.query<{ config: ProviderConnection["config"] }>(
    "select config from platform.provider_connections where workspace_id = $1 and id = $2 and status = 'verified' and revoked_at is null for share", [scope.workspaceId, connectionId]);
  const config = rows[0]?.config as AwsConnectionConfig | undefined;
  if (config?.provider !== "aws") return null;
  // Held until commit: the account cannot pass to another workspace while this environment is being bound to it.
  const { repos } = await import("@/lib/controlplane/db");
  if (!await repos.awsAccounts.usable(tx, { workspaceId: scope.workspaceId, config }, { lock: true })) return null;
  const [{ rotations }] = await tx.query<{ rotations: number }>(
    "select count(*)::int as rotations from platform.connection_rotations where workspace_id = $1 and connection_id = $2 and status = 'promoted'", [scope.workspaceId, connectionId]);
  const authority = digest({ project: scope.projectId, connection: connectionId, config: connectionConfigDigest(config), rotations: Number(rotations), account: config.accountId, region: scope.region });
  const bound = await tx.query<{ version: number }>(
    `insert into platform.aws_environment_bindings as b (workspace_id, environment_id, project_id, connection_id, account_id, region, authority_digest)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (workspace_id, environment_id) do update
       set project_id = excluded.project_id, connection_id = excluded.connection_id, account_id = excluded.account_id, region = excluded.region,
           authority_digest = excluded.authority_digest,
           version = case when b.authority_digest = excluded.authority_digest then b.version else b.version + 1 end,
           bound_at = case when b.authority_digest = excluded.authority_digest then b.bound_at else clock_timestamp() end
     returning version`,
    [scope.workspaceId, scope.environmentId, scope.projectId, connectionId, config.accountId, scope.region, authority]);
  return { state: "active", target: {
    kind: "customer-owned", workspaceId: scope.workspaceId, projectId: scope.projectId, environmentId: scope.environmentId,
    accountId: config.accountId, region: scope.region as AwsBetaTarget["region"], connectionId, bindingVersion: Number(bound[0].version),
  } };
}

async function check(sql: Sql, scope: AwsReleaseScope, options: AwsReleaseOptions, reviewed: { stored: unknown } | null): Promise<AwsReleaseCheck> {
  return sql.tx(async (tx) => {
    const found = await resolve(tx, scope.workspaceId, scope.connectionId);
    if ("missing" in found) return found.missing === "binding_unavailable" ? refuse(found.missing) : { ok: false, reason: found.missing, message: "That connection does not exist in this workspace." };
    const connectionId = found.connection.id;
    const binding = await bind(tx, scope, connectionId);
    // Readiness first: "revoked" or "not verified" says more than "no binding".
    const ready = await loadAwsDeployReadiness(tx, { workspaceId: scope.workspaceId, connectionId, environmentId: scope.environmentId, resourceTypes: options.resourceTypes, now: options.now });
    if (!ready.ok) return ready;
    const { workspaceId, projectId, environmentId } = scope;
    const match = validateAwsBetaTarget({
      policy: options.policy ?? awsBetaTargetPolicy(), scope: { workspaceId, projectId, environmentId },
      // At review the current binding is what the person is shown, so it is the reviewed target.
      reviewed: reviewed ? reviewed.stored : binding?.target, binding,
    });
    return match.ok ? { ok: true, reviewed: match.target, policyVersion: ready.policyVersion, expiresAt: ready.expiresAt } : refuse(binding ? match.reason : "binding_unavailable");
  });
}

/** At review: may this environment's release go to AWS, and to which exact target? */
export const reviewAwsRelease = (sql: Sql, scope: AwsReleaseScope, options: AwsReleaseOptions = {}): Promise<AwsReleaseCheck> => check(sql, scope, options, null);

/** Right before dispatch: is the target still exactly the reviewed one, and may it deploy now? */
export const recheckAwsRelease = (sql: Sql, scope: AwsReleaseScope, stored: unknown, options: AwsReleaseOptions = {}): Promise<AwsReleaseCheck> => check(sql, scope, options, { stored });
