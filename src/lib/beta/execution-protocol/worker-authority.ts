/** Authority shared by the native operation-start CAS and each worker effect; called in the SAME native transaction. */
import {explicitWorkflowId} from '@/lib/controlplane/explicit-workflow-id';
import {digest} from '@/lib/controlplane/digest';
import type {Sql} from '@/lib/controlplane/types';
import * as leases from '@/lib/controlplane/db/repos/leases';
import * as operations from '@/lib/controlplane/db/repos/operations';
import {dbNow,deny,hash,id,isObj,n,millis,run,uuid,temporalRunId,type Row} from './common';
import {capture,lockBudgets} from './authority';
import {approvedUntil} from './approval-authority';
import type {ExecutionRef} from './contracts';
export const refOf=(r:Row):ExecutionRef=>{if(!['workspace_id','project_id','environment_id','operation_id','deployment_id','revision_id'].every(k=>id(r[k])))return deny('unavailable');
 return {workspaceId:String(r.workspace_id),projectId:String(r.project_id),environmentId:String(r.environment_id),operationId:String(r.operation_id),deploymentId:String(r.deployment_id),revisionId:String(r.revision_id)};};
export async function lockRequest(tx:Sql,ref:ExecutionRef){
 if(!ref||![ref.workspaceId,ref.projectId,ref.environmentId,ref.operationId,ref.deploymentId,ref.revisionId].every(id))return deny('invalid_input');
 const [r]=await tx.query<Row>(`select * from zenith_execution.requests where (workspace_id,project_id,environment_id,operation_id,deployment_id,revision_id)=($1,$2,$3,$4,$5,$6) for update`,
 [ref.workspaceId,ref.projectId,ref.environmentId,ref.operationId,ref.deploymentId,ref.revisionId]);if(!r)return deny('denied');return r;
}
export async function workerSnapshot(tx:Sql,r:Row){
 const ref=refOf(r);if(!id(r.requested_by))return deny('denied');
 if(r.state==='approval_pending')return deny('approval_required');
 if(!['queued','starting','running'].includes(String(r.state)))return deny('needs_reconciliation');
 const b=await lockBudgets(tx,ref.workspaceId),snap=await capture(tx,{workspaceId:ref.workspaceId,actorId:r.requested_by},ref,b,r);
 const [parent]=await tx.query<Row>(`select d.status,d.data,rm.manifest from public.deployments d join public.revisions v on (v.workspace_id,v.project_id,v.id)=(d.workspace_id,d.project_id,d.revision_id)
 join public.revision_manifests rm on (rm.workspace_id,rm.revision_id)=(v.workspace_id,v.id)
 where (d.workspace_id,d.project_id,d.environment_id,d.id,d.revision_id)=($1,$2,$3,$4,$5) and d.ended_at is null for share of d,v,rm`,
 [ref.workspaceId,ref.projectId,ref.environmentId,ref.deploymentId,ref.revisionId]);
 if(!parent||!['planning','applying','verifying'].includes(String(parent.status))||!isObj(parent.data)||parent.data.executionProtocol!=='explicit-v1'||
 parent.data.operationId!==ref.operationId||digest(parent.manifest)!==snap.manifestDigest)return deny('review_changed');
 const approvalExpiry=await approvedUntil(tx,r,snap.policyEvaluation.summary,snap.policyEvaluation.evaluation.evaluated.policyVersion,r.state!=='queued');
 return {...snap,expiry:Math.min(snap.expiry,approvalExpiry)};
}
/** The queue row is the outbox. Native operation + environment fence must be live before a temporal start may be claimed. */
export function prepareExecutionStart(db:Sql,ref:ExecutionRef,workerIdentity:string){return run(db,true,async tx=>{
 const r=await lockRequest(tx,ref);const c=await workerSnapshot(tx,r);
 if(c.policy.worker_identity!==workerIdentity||!id(workerIdentity))return deny('denied');
 const [op]=await tx.query<Row>(`select status,proposal_digest,lease_holder,lease_until,fence_token,lease_scope,proposal,expires_at from platform.operations
 where workspace_id=$1 and id=$2 and environment_id=$3 and project_id=$4 for update`,[ref.workspaceId,ref.operationId,ref.environmentId,ref.projectId]);
 if(!op||!isObj(op.proposal)||!isObj(op.proposal.input)||op.proposal.input.executionProtocol!=='explicit-v1'||op.proposal.input.reviewDigest!==c.reviewDigest||
 !hash(op.proposal_digest)||digest(op.proposal)!==op.proposal_digest)return deny('review_changed');
 const now=await dbNow(tx);const ms=Math.min(1800000,Math.floor(Math.min(c.expiry,millis(op.expires_at))-now));
 if(!(ms>=1000))return deny('policy_unavailable');
 if(r.state==='starting'||r.state==='running'){
  if(op.status!=='running'||op.lease_holder!==workerIdentity||millis(op.lease_until)<=now||!(n(op.fence_token)>0))return deny('needs_reconciliation');
  await leases.assertFence(tx,'env:'+ref.environmentId,n(op.fence_token));return {ok:true as const,ref,workerIdentity,operationFence:n(op.fence_token)};
 }
 if(op.status!=='queued'||r.state!=='queued')return deny('needs_reconciliation');
 const lease=await leases.acquire(tx,{scope:'env:'+ref.environmentId,workspaceId:ref.workspaceId,holder:'explicit:'+ref.operationId,ttlMs:ms});
 if(!lease)return deny('environment_busy');
 const claimed=await operations.claimForExecution(tx,{workspaceId:ref.workspaceId,id:ref.operationId,expectedDigest:op.proposal_digest,holder:workerIdentity,leaseMs:ms,lease,expectedPolicyVersion:c.policyEvaluation.evaluation.evaluated.policyVersion});
 if(claimed.fenceToken!==lease.fenceToken)return deny('unconfirmed');
 if(!(await tx.query("update zenith_execution.requests set state='starting',updated_at=clock_timestamp() where operation_id=$1 and state='queued' returning operation_id",[ref.operationId])).length)return deny('review_changed');
 return {ok:true as const,ref,workerIdentity,operationFence:lease.fenceToken};
});}
export async function assertReleaseStartAuthority(tx:Sql,ref:ExecutionRef,namespace:string,endpointDigest:string,queue:string){
 const r=await lockRequest(tx,ref);if(r.state!=='starting')return deny('denied');
 const c=await workerSnapshot(tx,r);
 if(c.policy.temporal_namespace!==namespace||c.policy.endpoint_digest!==endpointDigest||c.policy.task_queue!==queue)return deny('denied');
 const op=await nativeFence(tx,ref,c.policy.worker_identity as string);if(!op)return deny('denied');
}
/** No workflow start marker or fake 'known run' in an application request suffices. */
export async function nativeFence(tx:Sql,ref:ExecutionRef,worker:string){
 const [o]=await tx.query<Row>(`select o.fence_token,o.workflow_id,o.recovery_epoch::integer as epoch, least(o.lease_until,o.expires_at,l.expires_at) as valid_until from platform.operations o join platform.leases l
 on l.workspace_id=o.workspace_id and l.scope=o.lease_scope and l.fence_token=o.fence_token
 where o.workspace_id=$1 and o.project_id=$2 and o.environment_id=$3 and o.id=$4 and o.status='running' and o.lease_scope=$5
 and o.lease_holder=$6 and l.holder=$7 and l.released_at is null and o.recovery_epoch=platform.current_recovery_epoch() and
 least(o.lease_until,o.expires_at,l.expires_at)>clock_timestamp() and o.proposal->'input'->>'executionProtocol'='explicit-v1' for share of o,l`,
 [ref.workspaceId,ref.projectId,ref.environmentId,ref.operationId,'env:'+ref.environmentId,worker,'explicit:'+ref.operationId]);
 return o&&n(o.fence_token)>0&&o.workflow_id===explicitWorkflowId(ref.operationId,n(o.epoch))?o:null;
}
export async function observedStart(tx:Sql,ref:ExecutionRef,runId?:string,actualWorkflowId?:string){
 const {get}=await import('@/lib/controlplane/db/repos/workflow-start-intents');
 const i=await get(tx,ref.workspaceId,ref.operationId);
 if(!i||i.phase!=='acknowledged')return null;
 if(!temporalRunId(i.run_id)||!uuid(i.attempt_id)||(runId!==undefined&&runId!==i.run_id)||!hash(i.evidence_digest)||!Number.isFinite(millis(i.observed_start_at))||
 i.binding.kind!=='explicitRelease'||i.binding.workflowId!==explicitWorkflowId(ref.operationId,i.binding.recoveryEpoch??0)||(actualWorkflowId!==undefined&&actualWorkflowId!==i.binding.workflowId)||i.binding.workflowType!=='explicitAwsReleaseWorkflow'||digest(i.binding.arguments)!==digest(ref)||
 i.evidence_digest!==digest({format:'zenith.workflow-start-readback.v1',bindingDigest:i.binding_digest,attemptId:i.attempt_id,runId:i.run_id,startedAt:new Date(millis(i.observed_start_at)).toISOString()}))return deny('denied');
 const [match]=await tx.query(`select 1 from zenith_execution.requests r join zenith_execution.policies p using(workspace_id,project_id,environment_id,mode)
 join platform.operations o on o.workspace_id=r.workspace_id and o.id=r.operation_id
 where r.operation_id=$1 and p.enabled and p.temporal_namespace=$2 and p.endpoint_digest=$3 and p.task_queue=$4 and o.proposal_digest=$5 and o.input_digest=$6
 and o.workflow_id=$7 and o.recovery_epoch=$8 and o.recovery_epoch=platform.current_recovery_epoch() and r.review_digest=o.proposal->'input'->>'reviewDigest' for share of p,o`,[ref.operationId,i.binding.namespace,i.binding.endpointDigest,i.binding.taskQueue,i.binding.proposalDigest,i.binding.inputDigest,i.binding.workflowId,i.binding.recoveryEpoch??0]);if(!match)return deny('denied');
 return i;
}
