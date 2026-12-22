import type {Sql} from "@/lib/controlplane/types";
import type {ExecutionRef} from "../execution-protocol/contracts";
/** A successful rollout proves neither teardown nor zero cost. Read only independently supplied, scoped and retained reconciliation; never refunds quota. */
export async function readTeardownAssessment(tx:Sql,q:ExecutionRef,member:{actorId:string;workspaceId:string}){
 if(member.workspaceId!==q.workspaceId)return null;
 const [r]=await tx.query<{inventory:string|null;complete:boolean|null;through:string|null;assets:number|null;fresh:boolean|null;bill:string|null;charge:string|null;currency:string|null;period_end:string|null;finalized:string|null}>(`select a.inventory_digest inventory,(a.complete and a.ties=1) complete,a.scan_through::text through,a.remaining assets,(a.valid_until>clock_timestamp()) fresh,case when b.ties=1 then b.statement_digest end bill,
 b.amount_milli_usd::text charge,b.currency,b.period_end::text period_end,b.finalized_at::text finalized
 from zenith_execution.requests r join public.members m on m.workspace_id=r.workspace_id and m.id=$7 and m.role in('viewer','editor','admin')
 left join lateral(select i.*,count(*) over(partition by i.scan_through) ties from zenith_execution.teardown_inventory i where i.operation_id=r.operation_id and i.target_digest=r.target_digest
 and i.scan_through<=clock_timestamp() order by i.scan_through desc limit 1)a on true
 left join lateral(select s.*,count(*) over(partition by s.finalized_at) ties from zenith_execution.release_statements s join zenith_execution.teardown_inventory i on (i.operation_id,i.inventory_digest,i.target_digest)=(s.operation_id,s.inventory_digest,s.target_digest) and i.complete where s.operation_id=r.operation_id and s.target_digest=r.target_digest
 and s.finalized_at<=clock_timestamp() and s.period_end>=i.scan_through
 and s.attribution='exact-operation' and s.finalized_at>=s.period_end and s.producer is distinct from i.producer order by s.finalized_at desc limit 1)b on true
 where (r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id,r.operation_id)=($1,$2,$3,$4,$5,$6) for share of r,m`,
  [q.workspaceId,q.projectId,q.environmentId,q.deploymentId,q.revisionId,q.operationId,member.actorId]);
 if(!r)return null;const measured=r.complete&&r.inventory&&r.through!==null&&Number.isSafeInteger(r.assets)&&typeof r.assets==="number"&&r.assets>=0;
 return {resources:!measured?"not-confirmed" as const:(r.assets??0)>0?"assets-retained" as const:"absence-recorded" as const,
  inventoryCurrent:measured?Boolean(r.fresh):false,inventoryAt:measured?new Date(r.through!).toISOString():null,billing:r.bill&&r.period_end&&r.finalized&&r.currency==="USD"&&/^[0-9]{1,13}$/.test(r.charge??"")?{
   state:"final-attributed" as const,amountMilliUsd:Number(r.charge),through:new Date(r.period_end).toISOString(),asOf:new Date(r.finalized).toISOString()}:{state:"not-confirmed" as const},reservationRelease:"not-authorized" as const};
}
