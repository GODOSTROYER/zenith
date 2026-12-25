/**
 * Stored results of AWS connection checks (`platform.aws_connection_checks`), keyed by the exact connection config.
 *
 * The digest is the binding: change a role, account, region or external id and every earlier result stops applying. No
 * row means unknown, and callers treat unknown as "may not deploy". Every function filters on the workspace.
 */
import type { ConnectionConfig, ProviderConnection } from "@/lib/credentials/types";
import type { Sql } from "@/lib/controlplane/types";
import { digest } from "@/lib/controlplane/digest";
import { AWS_TRUST_CHECK_VERSION } from "@/lib/credentials/aws/trust-refusal";

export type AwsCheckKind = "trust" | "deploy_permissions";
export type AwsCheckOutcome = "passed" | "failed" | "inconclusive";

export interface AwsConnectionCheck {
  workspaceId: string;
  connectionId: string;
  configDigest: string;
  kind: AwsCheckKind;
  outcome: AwsCheckOutcome;
  /** version of the check that produced this result; an older one no longer counts */
  checkVersion: number;
  policyVersion?: string;
  detail: Record<string, unknown>;
  checkedAt: string;
  expiresAt?: string;
}

interface Row {
  workspace_id: string;
  connection_id: string;
  config_digest: string;
  kind: AwsCheckKind;
  outcome: AwsCheckOutcome;
  check_version: number;
  policy_version: string | null;
  detail: Record<string, unknown>;
  checked_at: string | Date;
  expires_at: string | Date | null;
}
const COLUMNS = "workspace_id, connection_id, config_digest, kind, outcome, check_version, policy_version, detail, checked_at, expires_at";
const iso = (value: string | Date): string => new Date(value).toISOString();
const toCheck = (r: Row): AwsConnectionCheck => ({
  workspaceId: r.workspace_id, connectionId: r.connection_id, configDigest: r.config_digest, kind: r.kind, outcome: r.outcome,
  checkVersion: Number(r.check_version), ...(r.policy_version ? { policyVersion: r.policy_version } : {}), detail: r.detail ?? {},
  checkedAt: iso(r.checked_at), ...(r.expires_at ? { expiresAt: iso(r.expires_at) } : {}),
});

export const connectionConfigDigest = (config: ConnectionConfig): string => digest(config);

export interface RecordAwsCheckInput {
  workspaceId: string;
  connectionId: string;
  /** the config that was actually checked, not whatever is stored now */
  config: ConnectionConfig;
  kind: AwsCheckKind;
  outcome: AwsCheckOutcome;
  checkVersion: number;
  policyVersion?: string;
  detail?: Record<string, unknown>;
  /** seconds until the result stops counting; omitted means it lasts until the config changes or a newer check replaces it */
  ttlSec?: number;
}

/** Replace the result for this exact config and kind. */
export async function recordAwsCheck(sql: Sql, input: RecordAwsCheckInput): Promise<AwsConnectionCheck> {
  const rows = await sql.query<Row>(
    `insert into platform.aws_connection_checks (workspace_id, connection_id, config_digest, kind, outcome, check_version, policy_version, detail, checked_at, expires_at)
     select $1, $2, $3, $4, $5, $6::int, $7, $8::text::jsonb, t.now, case when $9::int is null then null else t.now + ($9::int * interval '1 second') end
       from (select clock_timestamp() as now) t
     on conflict (workspace_id, connection_id, config_digest, kind) do update
       set outcome = excluded.outcome, check_version = excluded.check_version, policy_version = excluded.policy_version,
           detail = excluded.detail, checked_at = excluded.checked_at, expires_at = excluded.expires_at
     returning ${COLUMNS}`,
    [input.workspaceId, input.connectionId, connectionConfigDigest(input.config), input.kind, input.outcome, input.checkVersion,
      input.policyVersion ?? null, JSON.stringify(input.detail ?? {}), input.ttlSec ?? null]);
  return toCheck(rows[0]);
}

/** The stored result for this connection's CURRENT config, or null when it was never checked. */
export async function getAwsCheck(sql: Sql, connection: Pick<ProviderConnection, "id" | "workspaceId" | "config">, kind: AwsCheckKind): Promise<AwsConnectionCheck | null> {
  const rows = await sql.query<Row>(
    `select ${COLUMNS} from platform.aws_connection_checks where workspace_id = $1 and connection_id = $2 and config_digest = $3 and kind = $4`,
    [connection.workspaceId, connection.id, connectionConfigDigest(connection.config), kind]);
  return rows.length ? toCheck(rows[0]) : null;
}

/** Pure: a stored trust result that still counts. */
export const trustCheckPasses = (check: AwsConnectionCheck | null): boolean =>
  check !== null && check.kind === "trust" && check.outcome === "passed" && check.checkVersion >= AWS_TRUST_CHECK_VERSION;

/** What the credential broker asks before it opens a deploy or secret-writer session. */
export async function awsTrustProven(sql: Sql, connection: ProviderConnection): Promise<boolean> {
  return trustCheckPasses(await getAwsCheck(sql, connection, "trust"));
}
