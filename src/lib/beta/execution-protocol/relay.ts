import type {PlatformDbHandle} from '@/lib/controlplane/db';
import {startWorkflowIntent,recoverWorkflowStartIntent} from '@/lib/workflows/start-intent';
import type {ExecutionRef} from './contracts';
import {prepareExecutionStart,refOf} from './worker-authority';
import type {Row} from './common';
/** Single bounded relay tick. Empty install defaults to OFF. A runtime opt-in alone cannot create an enrollment, policy or provider capability. */
export async function relayExplicitExecution(db:PlatformDbHandle,worker:string){
 if(process.env.ZENITH_EXPLICIT_EXECUTION_RELAY!=='1'||db.kind!=='postgres')return 'off';
 const rows=await db.query<Row>(`with batch as(select r.operation_id from zenith_execution.requests r join zenith_execution.policies p using(workspace_id,project_id,environment_id,mode)
 where r.state in('queued','starting') and p.enabled and p.worker_identity=$1 and p.valid_until>clock_timestamp() and r.valid_until>clock_timestamp()
 and r.relay_after<=clock_timestamp() order by r.relay_after,r.operation_id limit 4 for update of r skip locked)
 update zenith_execution.requests r set relay_after=clock_timestamp()+interval '15 seconds' from batch where r.operation_id=batch.operation_id returning r.*`,[worker]);
 for(const r of rows){const ref:ExecutionRef=refOf(r);const a=await prepareExecutionStart(db,ref,worker);if(!a.ok){
   if(['denied','not_enrolled','policy_unavailable','configuration_unavailable','target_unavailable','source_unavailable','review_changed','needs_reconciliation','approval_required'].includes(a.code))
    await db.query("update zenith_execution.requests set state='reconciliation_required',updated_at=clock_timestamp() where workspace_id=$1 and operation_id=$2 and state in('queued','starting')",[ref.workspaceId,ref.operationId]);
   continue;}
  try{const [prior]=await db.query<{phase:string}>('select phase from platform.workflow_start_intents where workspace_id=$1 and operation_id=$2',[ref.workspaceId,ref.operationId]);
   if(prior&&prior.phase!=='prepared'){
    if(prior.phase==='attempted'&&await recoverWorkflowStartIntent(db,ref.workspaceId,ref.operationId)==='refused')await db.query("update zenith_execution.requests set state='reconciliation_required',updated_at=clock_timestamp() where workspace_id=$1 and operation_id=$2 and state='starting'",[ref.workspaceId,ref.operationId]);
   }else await startWorkflowIntent('explicitRelease',ref);
  }catch{/* prepared/attempted durable start (or a degraded broker). The next tick reads the same ID; never authorize a different one. */}
 }
 // An abandoned or expired authorization cannot be silently freed or rerun.
 await db.query(`update zenith_execution.requests r set state='reconciliation_required',updated_at=clock_timestamp() where r.state in('approval_pending','queued','starting','running')
 and exists(select 1 from zenith_execution.policies p where (p.workspace_id,p.project_id,p.environment_id,p.mode)=(r.workspace_id,r.project_id,r.environment_id,r.mode) and p.worker_identity=$1)
 and (r.valid_until<=clock_timestamp() or exists(select 1 from platform.operations o where o.workspace_id=r.workspace_id and o.id=r.operation_id and o.recovery_epoch<>platform.current_recovery_epoch()) or r.state in('starting','running') and not exists(select 1 from platform.operations o where o.workspace_id=r.workspace_id and o.id=r.operation_id and o.status='running' and o.lease_until>clock_timestamp()))`,[worker]);
 return 'checked';
}
export function startExplicitExecutionRelay(db:PlatformDbHandle,worker:string,active:()=>boolean){
 if(process.env.ZENITH_EXPLICIT_EXECUTION_RELAY!=='1'||db.kind!=='postgres')return ()=>{};
 let busy=false;const timer=setInterval(()=>{if(busy||!active())return;busy=true;void relayExplicitExecution(db,worker).catch(()=>undefined).finally(()=>{busy=false;});},5000);timer.unref();return ()=>clearInterval(timer);
}
