/**
 * Durable bindings and host names of managed AWS environments, on the platform database.
 *
 * Only server-side operator flows write here. A binding's version moves when it is released or bound again, so a review
 * recorded against an earlier use of the account stops matching.
 */
import type { Sql } from "@/lib/controlplane/types";
import type { ManagedAwsConfigState } from "./config";
import { ManagedAwsError } from "./errors";
import { managedKey, type ManagedScope } from "./names";
import type { ManagedAwsBinding } from "./target";

type ReadyConfig = Extract<ManagedAwsConfigState, { state: "ready" }>;

interface BindingRow {
  workspace_id: string; project_id: string; environment_id: string; managed_target_id: string; account_id: string; region: string;
  binding_version: number | string; target_digest: string; resource_key: string; state: ManagedAwsBinding["state"];
}

const toBinding = (r: BindingRow): ManagedAwsBinding => ({
  workspaceId: r.workspace_id, projectId: r.project_id, environmentId: r.environment_id, managedTargetId: r.managed_target_id, accountId: r.account_id,
  region: r.region, bindingVersion: Number(r.binding_version), targetDigest: r.target_digest, resourceKey: r.resource_key, state: r.state,
});

const COLUMNS = "workspace_id,project_id,environment_id,managed_target_id,account_id,region,binding_version,target_digest,resource_key,state";

/** The environment's binding in this exact workspace and project, whatever its state. */
export async function loadManagedBinding(sql: Sql, scope: ManagedScope): Promise<ManagedAwsBinding | null> {
  const [row] = await sql.query<BindingRow>(`select ${COLUMNS} from platform.managed_aws_bindings where workspace_id=$1 and project_id=$2 and environment_id=$3`, [scope.workspaceId, scope.projectId, scope.environmentId]);
  return row ? toBinding(row) : null;
}

/** Whether an environment is, or is still being removed from, the managed account. */
export async function hasLiveManagedBinding(sql: Sql, scope: Pick<ManagedScope, "workspaceId" | "environmentId">): Promise<boolean> {
  const rows = await sql.query(`select 1 from platform.managed_aws_bindings where workspace_id=$1 and environment_id=$2 and state<>'released'`, [scope.workspaceId, scope.environmentId]);
  return rows.length > 0;
}

/** Idempotent for the same target. Refuses an environment bound elsewhere, being removed, or owned by another workspace. */
export async function bindManagedEnvironment(sql: Sql, scope: ManagedScope, config: ReadyConfig): Promise<ManagedAwsBinding> {
  const t = config.target;
  const key = managedKey(t.managedTargetId, scope);
  return sql.tx(async tx => {
    await tx.query(`insert into platform.managed_aws_bindings(${COLUMNS}) values($1,$2,$3,$4,$5,$6,1,$7,$8,'active') on conflict (environment_id) do nothing`,
      [scope.workspaceId, scope.projectId, scope.environmentId, t.managedTargetId, t.workloadAccountId, t.region, config.digest, key]);
    const [row] = await tx.query<BindingRow>(`select ${COLUMNS} from platform.managed_aws_bindings where environment_id=$1 for update`, [scope.environmentId]);
    const b = row && toBinding(row);
    if (!b || b.workspaceId !== scope.workspaceId || b.projectId !== scope.projectId || b.resourceKey !== key || b.accountId !== t.workloadAccountId || b.region !== t.region || b.state === "draining" || (b.state === "active" && b.targetDigest !== config.digest)) {
      throw new ManagedAwsError("binding_refused", "This environment already has a different managed AWS binding.");
    }
    if (b.state === "active") return b;
    const [again] = await tx.query<BindingRow>(`update platform.managed_aws_bindings set state='active',target_digest=$2,binding_version=binding_version+1,updated_at=clock_timestamp() where environment_id=$1 returning ${COLUMNS}`, [scope.environmentId, config.digest]);
    return toBinding(again);
  });
}

/**
 * Stops new deployments: only teardown accepts a draining binding. The version stays, so the removal that was reviewed
 * against it still matches; it moves when the binding is released and again if the environment is bound anew.
 */
export async function drainManagedBinding(sql: Sql, scope: ManagedScope): Promise<ManagedAwsBinding> {
  const [row] = await sql.query<BindingRow>(
    `update platform.managed_aws_bindings set state='draining',updated_at=clock_timestamp()
     where workspace_id=$1 and project_id=$2 and environment_id=$3 and state in ('active','draining') returning ${COLUMNS}`, [scope.workspaceId, scope.projectId, scope.environmentId]);
  if (!row) throw new ManagedAwsError("binding_refused", "This environment has no managed AWS binding to remove.");
  return toBinding(row);
}

/** Only after teardown read back that nothing is left. Host names are retired, never freed. */
export async function releaseManagedBinding(sql: Sql, scope: ManagedScope, bindingVersion: number): Promise<void> {
  await sql.tx(async tx => {
    const rows = await tx.query(`update platform.managed_aws_bindings set state='released',binding_version=binding_version+1,updated_at=clock_timestamp()
      where workspace_id=$1 and project_id=$2 and environment_id=$3 and state='draining' and binding_version=$4 returning 1`, [scope.workspaceId, scope.projectId, scope.environmentId, bindingVersion]);
    if (rows.length !== 1) throw new ManagedAwsError("binding_refused", "The managed AWS binding changed while the environment was being removed.");
    await tx.query(`update platform.managed_aws_hosts set state='released',released_at=clock_timestamp() where workspace_id=$1 and environment_id=$2 and state='claimed'`, [scope.workspaceId, scope.environmentId]);
  });
}

/** Claims `host` for the environment, or refuses. A host once held by another environment is never handed over. */
export async function claimManagedHost(sql: Sql, scope: ManagedScope, host: string): Promise<void> {
  await sql.tx(async tx => {
    const bound = await tx.query(`select 1 from platform.managed_aws_bindings where workspace_id=$1 and project_id=$2 and environment_id=$3 and state='active' for update`, [scope.workspaceId, scope.projectId, scope.environmentId]);
    if (!bound.length) throw new ManagedAwsError("binding_refused", "Only an active managed AWS environment can hold a host name.");
    const [current] = await tx.query<{ host: string }>(`select host from platform.managed_aws_hosts where environment_id=$1 and state='claimed'`, [scope.environmentId]);
    if (current && current.host !== host) throw new ManagedAwsError("host_conflict", "This environment already has a different host name.");
    await tx.query(`insert into platform.managed_aws_hosts(host,workspace_id,environment_id,state) values($1,$2,$3,'claimed') on conflict (host) do nothing`, [host, scope.workspaceId, scope.environmentId]);
    const rows = await tx.query(`update platform.managed_aws_hosts set state='claimed',released_at=null where host=$1 and workspace_id=$2 and environment_id=$3 returning 1`, [host, scope.workspaceId, scope.environmentId]);
    if (rows.length !== 1) throw new ManagedAwsError("host_conflict", "This host name belongs to another environment.");
  });
}

export async function claimedManagedHost(sql: Sql, scope: Pick<ManagedScope, "workspaceId" | "environmentId">): Promise<string | null> {
  const [row] = await sql.query<{ host: string }>(`select host from platform.managed_aws_hosts where workspace_id=$1 and environment_id=$2 and state='claimed'`, [scope.workspaceId, scope.environmentId]);
  return row?.host ?? null;
}
