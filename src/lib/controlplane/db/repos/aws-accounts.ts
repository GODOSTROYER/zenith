/**
 * Which workspace an AWS account belongs to (`platform.aws_account_claims`): one account, one workspace.
 *
 * A workspace takes an account when one of its connections proves access to it, and keeps it until all of its connections
 * to that account are revoked. A failed re-verification does not release it. Several connections and environments of the
 * same workspace share the account.
 *
 * A runner connection only names an account; Zenith cannot check that name. So it never takes an account, and it is
 * refused when another workspace has it.
 *
 * Callers get yes or no, never the other workspace. Zenith's managed account is not a connection and is not covered here.
 */
import type { ConnectionConfig, ProviderConnection } from "@/lib/credentials/types";
import type { Sql } from "@/lib/controlplane/types";

/** Shown to someone who already proved access to the account, or named it for a runner. Says nothing about who has it. */
export const AWS_ACCOUNT_UNAVAILABLE =
  "This AWS account cannot be connected to this workspace. An AWS account can belong to only one Zenith workspace. Use another account, or ask your Zenith operator.";

/** The workspace whose verified connection is older than the claims table; the oldest one counts. Every later pass writes a claim. */
async function earlierHolder(sql: Sql, accountId: string): Promise<string | undefined> {
  const rows = await sql.query<{ workspace_id: string }>(
    `select workspace_id from platform.provider_connections
      where provider = 'aws' and mode <> 'runner' and status = 'verified' and config->>'accountId' = $1 order by created_at, id limit 1`, [accountId]);
  return rows[0]?.workspace_id;
}

/** Another workspace still has a connection to the account that is not revoked. Every statement here sees the latest commit. */
async function heldElsewhere(sql: Sql, workspaceId: string, accountId: string, lock: boolean): Promise<{ holder?: string; blocked: boolean }> {
  const claims = await sql.query<{ workspace_id: string }>(`select workspace_id from platform.aws_account_claims where account_id = $1${lock ? " for update" : ""}`, [accountId]);
  const holder = claims[0]?.workspace_id ?? (lock ? undefined : await earlierHolder(sql, accountId));
  if (holder === undefined || holder === workspaceId) return { holder, blocked: false };
  const live = await sql.query<{ id: string }>(
    "select id from platform.provider_connections where workspace_id = $1 and provider = 'aws' and config->>'accountId' = $2 and status <> 'revoked' limit 1", [holder, accountId]);
  return { holder, blocked: live.length > 0 };
}

/**
 * Take the account for this workspace, or refuse. Call it in the transaction that records the connection as verified.
 * The insert waits for a concurrent claim of the same account, and the row lock serialises everyone after it.
 */
export async function claim(tx: Sql, workspaceId: string, config: ConnectionConfig): Promise<boolean> {
  if (config.provider !== "aws") return true;
  if (config.mode === "runner") return !(await heldElsewhere(tx, workspaceId, config.accountId, false)).blocked;
  const first = await earlierHolder(tx, config.accountId) ?? workspaceId;
  await tx.query("insert into platform.aws_account_claims (account_id, workspace_id) values ($1, $2) on conflict (account_id) do nothing", [config.accountId, first]);
  const { holder, blocked } = await heldElsewhere(tx, workspaceId, config.accountId, true);
  if (holder === workspaceId) return true;
  if (holder === undefined || blocked) return false;
  await tx.query("update platform.aws_account_claims set workspace_id = $2, claimed_at = clock_timestamp() where account_id = $1", [config.accountId, workspaceId]);
  return true;
}

/** May this connection be used to change its account? In a transaction, `lock` keeps the answer true until commit. */
export async function usable(sql: Sql, connection: Pick<ProviderConnection, "workspaceId" | "config">, options: { lock?: boolean } = {}): Promise<boolean> {
  const { config, workspaceId } = connection;
  if (config.provider !== "aws") return true;
  if (config.mode === "runner") return !(await heldElsewhere(sql, workspaceId, config.accountId, false)).blocked;
  const rows = await sql.query<{ account_id: string }>(
    `select account_id from platform.aws_account_claims where account_id = $1 and workspace_id = $2${options.lock ? " for share" : ""}`, [config.accountId, workspaceId]);
  return rows.length === 1;
}
