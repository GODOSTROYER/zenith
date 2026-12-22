/**
 * A HELD LOCAL validation lease, not an AWS execution or budget credential.
 * Accept only the actual 0036 private worker fence. Invoke in the same service transaction
 * after release-intake's upstream role/policy/source/target checks; no new grants or write.
 */
import { z } from "zod";
import type { Sql } from "@/lib/controlplane/types";
import type { ReleaseKey } from "./plan";
import { managedId, positive, scopeSchema, sha, stamp } from "./authority";

const keySchema = scopeSchema.extend({deploymentId:managedId,revisionId:managedId});
const fenceSchema = z.strictObject({workerId:managedId,generation:z.number().int().min(1).max(3),leaseToken:z.uuid()});
export const heldManagedCapacitySchema = keySchema.extend({
  state:z.literal("leased"), mode:z.literal("zenith-managed"), reviewDigest:sha, targetDigest:sha,
  leaseGeneration:positive,validUntil:stamp,reserved:z.strictObject({
    buildSlots:z.literal(1),runtimeTasks:z.literal(2),upperCostMilliUsd:z.number().int().min(1).max(1_000_000_000_000),
  }),
});
export type HeldManagedCapacity = z.infer<typeof heldManagedCapacitySchema>;
export type ManagedValidationFence = z.infer<typeof fenceSchema>;

export async function readHeldManagedAwsCapacity(sql:Pick<Sql,"query">,k:ReleaseKey,fence:ManagedValidationFence):Promise<HeldManagedCapacity|null> {
  const key=keySchema.safeParse(k), token=fenceSchema.safeParse(fence);
  if(!key.success||!token.success)return null;
  try {
    const installed = await sql.query<{installed:boolean}>(`select to_regclass('public.beta_release_intake') is not null as installed`);
    if (installed.length!==1||installed[0].installed!==true)return null;
    // Materialize before the time check: a waiter must not inherit time spent waiting for the fence.
    const rows=await sql.query<{receipt:unknown}>(`with held as materialized (
      select i.workspace_id,i.project_id,i.environment_id,i.deployment_id,i.revision_id,i.review_digest,i.target_digest,i.mode,
        i.state,i.generation,i.build_slots,i.runtime_tasks,i.upper_cost_milli_usd,least(i.lease_until,i.expiry) as until_at
      from public.beta_release_intake i
      where (i.workspace_id,i.project_id,i.environment_id,i.deployment_id,i.revision_id)=($1,$2,$3,$4,$5)
        and i.mode='zenith-managed' and i.state='leased' and i.generation=$6 and i.worker_id=$7 and i.lease_token=$8::uuid
        and i.artifact_digest is null and i.lease_until is not null and isfinite(i.lease_until) and isfinite(i.expiry)
      for share of i)
      select jsonb_build_object('workspaceId',workspace_id,'projectId',project_id,'environmentId',environment_id,
        'deploymentId',deployment_id,'revisionId',revision_id,'mode',mode,'state',state,'leaseGeneration',generation,
        'reviewDigest',review_digest,'targetDigest',target_digest,
        'validUntil',to_char(until_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'reserved',jsonb_build_object('buildSlots',build_slots,'runtimeTasks',runtime_tasks,'upperCostMilliUsd',upper_cost_milli_usd)) as receipt
      from held where until_at>clock_timestamp()`,[key.data.workspaceId,key.data.projectId,key.data.environmentId,key.data.deploymentId,key.data.revisionId,
      token.data.generation,token.data.workerId,token.data.leaseToken]);
    if(rows.length!==1)return null;
    const r=heldManagedCapacitySchema.safeParse(rows[0].receipt);
    if(!r.success||r.data.workspaceId!==k.workspaceId||r.data.projectId!==k.projectId||r.data.environmentId!==k.environmentId||
      r.data.deploymentId!==k.deploymentId||r.data.revisionId!==k.revisionId||r.data.leaseGeneration!==fence.generation||
      Date.parse(r.data.validUntil)<=Date.now())return null;
    return r.data;
  } catch { return null; } // Unavailable/aborted transaction cannot contribute a receipt.
}
