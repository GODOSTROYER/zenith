import type {Sql} from '@/lib/controlplane/types';
import type {ExplicitReleaseActivities} from '@/lib/workflows/definitions/explicitAwsRelease';
import {Context} from '@temporalio/activity';
import type {ExecutionMode,ExecutionRef,ExecutionStage,ExecutionStageAdapter,StageOutcome} from './contracts';
import {lockRequest,observedStart} from './worker-authority';
import {readAuthorizedStage,takeExecutionStage,settleExecutionStage} from './stages';
export type AdapterResolver=(mode:ExecutionMode,stage:ExecutionStage)=>ExecutionStageAdapter|null|Promise<ExecutionStageAdapter|null>;
export async function markExplicitUncertain(db:Sql,ref:ExecutionRef,runId:string,workflowId:string){
 await db.tx(async tx=>{const r=await lockRequest(tx,ref);if(!['running','starting'].includes(String(r.state))||!await observedStart(tx,ref,runId,workflowId))return;
 await tx.query("update zenith_execution.requests set state='reconciliation_required',updated_at=clock_timestamp() where operation_id=$1 and state in('starting','running')",[ref.operationId]);});
}
/** Private worker composition; signed-in users never see claim UUID/fence, adapter, worker id or SQL handle. */
function compose(db:Sql,worker:string,adapters:AdapterResolver,who:()=>{workflowId:string;runId:string}|undefined):ExplicitReleaseActivities{
 return {
  async advanceExplicitRelease({ref,stage}){const actual=who();if(!actual||!actual.workflowId)return 'reconciliation_required';
   const a=await takeExecutionStage(db,ref,stage,worker,actual.runId,actual.workflowId);if(!a.ok)return 'reconciliation_required';
   if(a.action==='done')return 'observed';if(a.action==='retained')return 'retained';if(a.action==='await_start')return 'pending';if(!('claim' in a))return 'reconciliation_required';
   const driver=await adapters(a.claim.mode,a.claim.stage);if(!driver)return 'reconciliation_required';
   let outcome:StageOutcome;
   try{if(!await db.tx(tx=>readAuthorizedStage(tx,a.claim)))return 'reconciliation_required';
    // Commit earlier DB CAS before calling any provider; a crash between these lines is NOT permission to send twice.
    outcome=a.action==='execute'?await driver.execute(a.claim):await driver.observe(a.claim);
   }catch{outcome={kind:'unknown'};}
   const x=await settleExecutionStage(db,a.claim,outcome);
   return x.ok?x.status==='observed'?'observed':outcome.kind==='refused'?'reconciliation_required':'pending':'reconciliation_required';
  },
  async markExplicitReconciliation({ref}){const actual=who();if(actual?.workflowId)await markExplicitUncertain(db,ref,actual.runId,actual.workflowId);}
 };
}
export function createExplicitReleaseActivities(db:Sql,worker:string):ExplicitReleaseActivities{
 const commissioned=compose(db,worker,async (mode,stage)=>stage==='verify'?(await import('../trusted-release/observer-worker')).createServingStageAdapterForWorker(db,worker):mode==='customer-owned'?
  (await import('../customer-execution/adapter')).createCustomerStageAdapterForWorker(db,worker):
  (await import('../managed-aws/execution/worker')).createManagedStageAdapterForWorker(db,worker),
  ()=>Context.current().info.workflowExecution);
 // A historic task delivered to an ordinary/non-commissioned worker must not even claim a stage.
 return {advanceExplicitRelease:input=>process.env.ZENITH_EXPLICIT_EXECUTION_RELAY==='1'?
   commissioned.advanceExplicitRelease(input):Promise.resolve('reconciliation_required'),
   markExplicitReconciliation:input=>process.env.ZENITH_EXPLICIT_EXECUTION_RELAY==='1'?
   commissioned.markExplicitReconciliation(input):Promise.resolve()};

}
/** Only test composition substitutes an inert provider; it does not skip SQL, operator policy, Temporal readback, lease, or evidence. */
export function createIsolatedReleaseActivities(db:Sql,worker:string,adapters:AdapterResolver,who:()=>{workflowId:string;runId:string}){
 if(process.env.NODE_ENV!=='test')throw new Error('isolated test only');return compose(db,worker,adapters,who);
}
