/** Read-only identity evidence, never release/admission authority. A successful result cannot dispatch. */
import type { Sql } from "@/lib/controlplane/types";
import type { AwsBetaScope, AwsBetaTarget } from "./aws-target";
import { validateAwsBetaTarget } from "./aws-target";

export interface SelectedAwsEnvironment {
  scope: AwsBetaScope;
  managementMode?: string;
  target?: { provider: string; region: string };
  region: string;
  connection?: {
    id: string; platformId?: string; provider: string; region: string; revoked: boolean;
  };
}
type Mode = AwsBetaTarget["kind"];
type Result = {
  identity: "unconfirmed" | "matched_records";
  ownership: Mode | null;
  reason: string;
  dispatchEnabled: false;
};
const result = (ownership: Mode | null, reason: string, matched = false): Result => ({
  identity: matched ? "matched_records" : "unconfirmed", ownership, reason, dispatchEnabled: false,
});
interface Evidence {
  policy: unknown; reviewed_target: unknown; current_binding: unknown;
  platform_account: string; platform_region: string; platform_verified: boolean;
}

// Optional, operator-owned reporting view, populated only from independently approved/re-read
// records. It is deliberately not created, granted, seeded or updated by this GET or by install.
// No caller-supplied target, arbitrary SQL identifier, credential fields or account ID in response.
async function readEvidence(sql: Sql, scope: AwsBetaScope, platformId: string): Promise<Evidence[]> {
  return sql.query<Evidence>(`select p.policy, p.reviewed_target, p.current_binding,
    c.config->>'accountId' as platform_account, c.config->>'region' as platform_region,
    coalesce(c.provider='aws' and c.config->>'provider'='aws'
      and c.mode=c.config->>'mode' and c.mode in ('oidc_web_identity','aws_assume_role')
      and c.status='verified' and c.verified_at is not null and c.revoked_at is null, false) as platform_verified
    from platform.aws_beta_target_preflight_v1 p
    left join platform.provider_connections c on c.workspace_id=p.workspace_id and c.id=$4
    where p.workspace_id=$1 and p.project_id=$2 and p.environment_id=$3
      and p.platform_connection_id=$4 and p.valid_until > statement_timestamp()
    limit 2`, [scope.workspaceId, scope.projectId, scope.environmentId, platformId]);
}

export async function readAwsTargetPreflight(selection: SelectedAwsEnvironment, store: () => Promise<Sql | null>): Promise<Result> {
  const mode: Mode | null = selection.managementMode === "zenith_managed" ? "customer-owned"
    : selection.managementMode === "fully_managed" ? "zenith-managed" : null;
  if (!mode) return result(null, "choose_aws_ownership");
  // A Kubernetes-backed managed connection does not prove a Zenith-operated AWS workload account.
  const conn = selection.connection;
  if (mode === "zenith-managed" && conn?.provider === "zenith") return result(mode, "managed_aws_runtime_not_bound");
  if (!selection.target || selection.target.provider !== "aws" || !selection.target.region || selection.target.region !== selection.region)
    return result(mode, "explicit_aws_region_required");
  if (!conn || conn.provider !== "aws" || conn.region !== selection.region || conn.revoked || !conn.platformId)
    return result(mode, "verified_aws_connection_required");
  let rows: Evidence[];
  try {
    const sql = await store();
    if (!sql) return result(mode, "ownership_evidence_unavailable");
    const [linked] = await sql.query<{ ok: boolean }>(`select true as ok from platform.provider_connections
      where workspace_id=$1 and id=$2 and status='verified' and verified_at is not null and revoked_at is null
        and provider='aws' and config->>'provider'='aws' and mode=config->>'mode'
        and mode in ('oidc_web_identity','aws_assume_role') and config->>'region'=$3`,
      [selection.scope.workspaceId, conn.platformId, selection.region]);
    if (linked?.ok !== true) return result(mode, "verified_aws_connection_required");
    rows = await readEvidence(sql, selection.scope, conn.platformId);
  } catch {
    return result(mode, "ownership_evidence_unavailable");
  }
  if (rows.length !== 1) return result(mode, rows.length ? "ambiguous_ownership_evidence" : "current_ownership_evidence_required");
  const row = rows[0];
  if (row.platform_verified !== true) return result(mode, "verified_aws_connection_required");
  const match = validateAwsBetaTarget({ scope: selection.scope, policy: row.policy, reviewed: row.reviewed_target, binding: row.current_binding });
  if (!match.ok) return result(mode, match.reason);
  if (match.target.kind !== mode || match.target.region !== selection.region || match.target.region !== row.platform_region ||
    match.target.accountId !== row.platform_account || (match.target.kind === "customer-owned" && match.target.connectionId !== conn.platformId))
    return result(mode, "environment_binding_mismatch");
  return result(mode, "identity_only_not_deployable", true);
}
