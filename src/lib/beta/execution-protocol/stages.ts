import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {randomUUID} from 'node:crypto';
import * as operations from '@/lib/controlplane/db/repos/operations';
import * as leases from '@/lib/controlplane/db/repos/leases';
import {verifyExecutionStageReceipt} from '@/lib/beta/execution-evidence';
import {STAGES,type ExecutionRef,type ExecutionStage,type StageClaim,type StageOutcome} from './contracts';
import {dbNow,deny,hash,id,image,Refusal,millis,n,run,uuid,temporalRunId,type Row} from './common';
import {lockRequest,nativeFence,observedStart,refOf,workerSnapshot} from './worker-authority';
import {touch} from './intake';
import {storedLineage} from './rollback';
type Attempt={generation:number;claim_id:string;lease_until:string;state:string;receipt_digest:string|null;provenance:'provider'|'retained'};
const exactStage=(stage:unknown):stage is ExecutionStage=>STAGES.includes(stage as ExecutionStage);
const retainedDigest=(r:Row,stage:ExecutionStage)=>digest({format:'zenith.retained-stage.v1',operation:r.operation_id,revision:r.revision_id,stage,source:r.restore_operation_id,original:r.restore_revision_id,receipt:r.retained_approval_digest,artifact:r.retained_artifact_digest});
const expected=(r:Row,stage:ExecutionStage,a:Attempt,f:number):StageClaim=>({
 ...refOf(r),...(r.intent==='rollback'?{rollback:storedLineage(r)!}:{}),stage,mode:r.mode as StageClaim['mode'],generation:n(a.generation),claimId:a.claim_id,operationFence:f,reviewDigest:String(r.review_digest),sourceDigest:String(r.source_digest),
 targetDigest:String(r.target_digest),requirementsDigest:String(r.requirements_digest),configDigest:String(r.config_digest),secretSetDigest:String(r.secret_set_digest),policyDigest:String(r.policy_digest),
 providerPolicyDigest:String(r.provider_policy_digest),previousRevisionId:r.previous_revision_id as string|null,artifactDigest:r.artifact_digest as string|null,
 validUntil:new Date(millis(a.lease_until)).toISOString()});
async function preceding(tx:Sql,ref:ExecutionRef,stage:ExecutionStage,r:Row){
 const done=await tx.query<{stage:ExecutionStage;receipt_digest:string;provenance:string}>(`select stage,receipt_digest,provenance from zenith_execution.stage_attempts where operation_id=$1 and state='observed'`,[ref.operationId]);
 const ix=STAGES.indexOf(stage);if(!STAGES.slice(0,ix).every(key=>done.some(v=>v.stage===key&&hash(v.receipt_digest)&&(r.intent==='rollback'&&['build','publish'].includes(key)?v.provenance==='retained'&&v.receipt_digest===retainedDigest(r,key):v.provenance==='provider')))||done.some(v=>STAGES.indexOf(v.stage)>ix)||
 (ix>=2&&!image(r.artifact_digest)))return deny('review_changed');
}
export type StageAction={ok:true;action:'execute'|'observe';claim:StageClaim}|{ok:true;action:'done'|'retained'|'await_start'};
export function takeExecutionStage(db:Sql,ref:ExecutionRef,stage:ExecutionStage,worker:string,runId:string,actualWorkflowId?:string){return run(db,true,async(tx):Promise<StageAction>=>{
 if(!exactStage(stage)||!id(worker)||!temporalRunId(runId))return deny('invalid_input');
 const r=await lockRequest(tx,ref);if(r.state==='verified'&&stage==='verify'&&await observedStart(tx,ref,runId,actualWorkflowId))return {ok:true,action:'done'};
 const c=await workerSnapshot(tx,r);if(c.policy.worker_identity!==worker||!['starting','running'].includes(String(r.state)))return deny('denied');
 const fence=await nativeFence(tx,ref,worker);if(!fence)return deny('needs_reconciliation');
 if(actualWorkflowId!==undefined&&fence.workflow_id!==actualWorkflowId)return deny('denied');
 const started=await observedStart(tx,ref,runId,actualWorkflowId);if(!started)return {ok:true,action:'await_start'};
 await preceding(tx,ref,stage,r);
 const old=await tx.query<Attempt>('select * from zenith_execution.stage_attempts where operation_id=$1 and stage=$2 for update',[ref.operationId,stage]);
 if(old.length){const a=old[0];if(a.state==='observed'){
   if(a.provenance==='retained'){if(!c.restore||!['build','publish'].includes(stage)||a.receipt_digest!==retainedDigest(r,stage))return deny('review_changed');return {ok:true,action:'retained'};}
   return {ok:true,action:'done'};} if(millis(a.lease_until)<=await dbNow(tx))return deny('needs_reconciliation');
 // Never returns 'execute' a second time, even after timeout/worker restart or if transport did not send.
 return {ok:true,action:'observe',claim:expected(r,stage,a,n(fence.fence_token))};}
 const until=Math.min(c.expiry,millis(fence.valid_until));if(!(until>await dbNow(tx)))return deny('needs_reconciliation');
 if(r.state==='starting'){if(stage!=='build')return deny('review_changed');await tx.query("update zenith_execution.requests set state='running',updated_at=clock_timestamp() where operation_id=$1 and state='starting'",[ref.operationId]);}
 if(c.restore&&(stage==='build'||stage==='publish')){
  // A prior release is not a new build. These are native retention checks with distinct provenance,
  // not a fresh AWS effect/receipt. No provider driver or build/publisher is invoked.
  const entry=await tx.query(`insert into zenith_execution.stage_attempts(operation_id,stage,generation,claim_id,state,provenance,receipt_digest,lease_until)
    select $1,$2,$3,$4,'observed','retained',$5,$6::timestamptz where clock_timestamp()<$6::timestamptz returning operation_id`,
    [ref.operationId,stage,STAGES.indexOf(stage)+1,randomUUID(),retainedDigest(r,stage),new Date(until).toISOString()]);
  if(entry.length!==1)return deny('needs_reconciliation');
  if(stage==='publish'&&!(await tx.query("update zenith_execution.requests set artifact_digest=retained_artifact_digest,updated_at=clock_timestamp() where operation_id=$1 and intent='rollback' and state='running' and artifact_digest is null and retained_artifact_digest=$2 returning operation_id",[ref.operationId,c.restore.artifactDigest])).length)return deny('needs_reconciliation');
  return {ok:true,action:'retained'};
 }
 const [a]=await tx.query<Attempt>(`insert into zenith_execution.stage_attempts(operation_id,stage,generation,claim_id,state,lease_until)
  select $1,$2,$3,$4,'claimed',$5::timestamptz where $5::timestamptz>clock_timestamp() returning *`,[ref.operationId,stage,STAGES.indexOf(stage)+1,randomUUID(),new Date(until).toISOString()]);
 if(!a)return deny('needs_reconciliation');return {ok:true,action:'execute',claim:expected(r,stage,a,n(fence.fence_token))};
});}
/** Checked only at point of use, never cache or treat a caller-projected StageClaim as a credential. */
export async function readAuthorizedStage(tx:Sql,claim:StageClaim):Promise<StageClaim|null>{
 try{return await authorized(tx,claim);}catch(e){if(e instanceof Refusal)return null;throw e;}
}
async function authorized(tx:Sql,claim:StageClaim):Promise<StageClaim|null>{
 if(!claim||!exactStage(claim.stage)||!uuid(claim.claimId)||!Number.isSafeInteger(claim.operationFence)||claim.operationFence<1)return null;
 const r=await lockRequest(tx,claim);if(r.state!=='running')return null;
 const c=await workerSnapshot(tx,r), f=await nativeFence(tx,refOf(r),c.policy.worker_identity as string);
 if(!f||n(f.fence_token)!==claim.operationFence||!await observedStart(tx,refOf(r)))return null;await preceding(tx,refOf(r),claim.stage,r);
 const [a]=await tx.query<Attempt>("select * from zenith_execution.stage_attempts where operation_id=$1 and stage=$2 and claim_id=$3 and state in('claimed','uncertain') and lease_until>clock_timestamp() for share",[claim.operationId,claim.stage,claim.claimId]);
 if(!a||millis(a.lease_until)<=await dbNow(tx))return null;const exact=expected(r,claim.stage,a,n(f.fence_token));return digest(claim)===digest(exact)?exact:null;
}
export function settleExecutionStage(db:Sql,claim:StageClaim,outcome:StageOutcome){return run(db,true,async tx=>{
 const r=await lockRequest(tx,claim);
 const [prior]=await tx.query<Attempt>('select * from zenith_execution.stage_attempts where operation_id=$1 and stage=$2 for update',[claim.operationId,claim.stage]);
 if(prior?.state==='observed'&&prior.claim_id===claim.claimId&&prior.generation===claim.generation&&outcome.kind==='observed'&&prior.receipt_digest===outcome.receiptDigest)return {ok:true as const,status:'observed' as const};
 if(!await readAuthorizedStage(tx,claim))return deny('needs_reconciliation');
 if(outcome.kind!=='observed'){
 // 'unchanged' is merely an observation; it does not authorize another effect. Keep quota + immutable claim.
 if(prior.state==='claimed')await tx.query("update zenith_execution.stage_attempts set state='uncertain' where operation_id=$1 and stage=$2 and claim_id=$3 and state='claimed'",[claim.operationId,claim.stage,claim.claimId]);
 return {ok:true as const,status:'pending' as const};}
 if(!hash(outcome.receiptDigest)||(claim.stage==='publish'?!image(outcome.artifactDigest):outcome.artifactDigest!==undefined&&outcome.artifactDigest!==claim.artifactDigest))return deny('needs_reconciliation');
 if(!await verifyExecutionStageReceipt(tx,claim,outcome.receiptDigest,outcome.artifactDigest))return deny('needs_reconciliation');
 // The successful CAS and corroboration (including the sole final pointer promotion) either commit together or roll back together.
 const ok=await tx.query(`update zenith_execution.stage_attempts set state='observed',receipt_digest=$4 where operation_id=$1 and stage=$2 and claim_id=$3 and state in('claimed','uncertain') and lease_until>clock_timestamp() returning operation_id`,
 [claim.operationId,claim.stage,claim.claimId,outcome.receiptDigest]);if(!ok.length)return deny('needs_reconciliation');
 if(claim.stage==='publish'&&!(await tx.query("update zenith_execution.requests set artifact_digest=$2,updated_at=clock_timestamp() where operation_id=$1 and artifact_digest is null and state='running' returning operation_id",[claim.operationId,outcome.artifactDigest])).length)return deny('needs_reconciliation');
 if(claim.stage==='verify'){
  const env=await tx.query("select 1 from public.environments where workspace_id=$1 and project_id=$2 and id=$3 and deployed_revision_id=$4 and active_deployment_id is null for share",[claim.workspaceId,claim.projectId,claim.environmentId,claim.revisionId]);
  if(env.length!==1||!(await tx.query("update zenith_execution.requests set state='verified',updated_at=clock_timestamp() where operation_id=$1 and state='running' and valid_until>clock_timestamp() returning operation_id",[claim.operationId])).length)return deny('needs_reconciliation');
  if(!await operations.transition(tx,{workspaceId:claim.workspaceId,id:claim.operationId,from:['running'],to:'succeeded',fence:{scope:'env:'+claim.environmentId,fenceToken:claim.operationFence}}))return deny('needs_reconciliation');
  if(!await leases.release(tx,{scope:'env:'+claim.environmentId,holder:'explicit:'+claim.operationId,fenceToken:claim.operationFence}))return deny('needs_reconciliation');
 }
 await touch(tx,String(r.workspace_id),String(r.project_id));return {ok:true as const,status:'observed' as const};
});}
