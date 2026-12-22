import {explicitWorkflowId} from "@/lib/controlplane/explicit-workflow-id";
import {randomUUID} from 'node:crypto';
import type {Sql} from '@/lib/controlplane/types';
import * as operations from '@/lib/controlplane/db/repos/operations';
import * as decisions from '@/lib/controlplane/db/repos/policy-decisions';
import {storedLineage,requestIntent} from './rollback';
import {assertCapacity,capture,lockBudgets,type Captured} from './authority';
import {dbNow,deny,hash,id,millis,n,run,scoped,sha,uuid,member,type Row} from './common';
import type {ExecutionIntentScope,ExecutionMode,ExecutionReceipt,ExecutionReview,ExecutionScope,ExecutionState,ExecutionSubject} from './contracts';
const states:ExecutionState[]=['approval_pending','queued','starting','running','cancelled','reconciliation_required','verified'];
export function receipt(r:Row):ExecutionReceipt{
 if(!id(r.region)||!id(r.service_id)||!sha(r.commit_sha)||!id(r.operation_id)||!id(r.deployment_id)||!id(r.revision_id)||!uuid(r.request_id)||
 !states.includes(r.state as ExecutionState)||!['customer-owned','zenith-managed'].includes(String(r.mode))||!Number.isSafeInteger(n(r.upper_cost_milli_usd))||
 (r.previous_revision_id!==null&&!id(r.previous_revision_id))||!Number.isFinite(millis(r.valid_until)))return deny('unavailable');
 const restore=storedLineage(r),a=n(r.approval_count);
 if(!Number.isInteger(a)||a<0||a>32||a>0&&(r.reviewer_role!=='admin'&&r.reviewer_role!=='editor'))return deny('unavailable');
 return {ok:true,...(restore?{rollback:{currentDeploymentId:restore.currentDeploymentId,currentRevisionId:restore.currentRevisionId,priorRevisionId:restore.priorRevisionId}}:{}),
 ...(a>0?{approval:{requiredCount:a,minRole:r.reviewer_role as 'admin'|'editor',separateReviewer:true}}:{}),mode:r.mode as ExecutionMode,state:r.state as ExecutionState,region:r.region,source:{serviceId:r.service_id,commitSha:r.commit_sha},requestId:r.request_id,operationId:r.operation_id,
 deploymentId:r.deployment_id,revisionId:r.revision_id,previousRevisionId:r.previous_revision_id,upperCostMilliUsd:n(r.upper_cost_milli_usd),validUntil:new Date(millis(r.valid_until)).toISOString()};
}
export function asReview(c:Captured):ExecutionReview{
 const {port,healthPath,plainCount,secretCount,externalCount}=c.configuration,a=c.policyEvaluation.summary,z=c.restore?.lineage;
 return {ok:true,...(a?{approval:a}:{}),...(z?{rollback:{currentDeploymentId:z.currentDeploymentId,currentRevisionId:z.currentRevisionId,priorRevisionId:z.priorRevisionId}}:{}),
 executionReviewToken:c.reviewDigest,mode:c.mode,region:c.region,source:{serviceId:c.serviceId,commitSha:c.commitSha},previousRevisionId:c.previousRevisionId,
 upperCostMilliUsd:c.upper,validUntil:new Date(c.reviewUntil).toISOString(),configuration:{port,healthPath,plainCount,secretCount,externalCount}};
}
export function reviewExecutionRequest(db:Sql,s:ExecutionSubject,q:ExecutionIntentScope){return run(db,false,async tx=>{
 scoped(s,q);requestIntent(q);await member(tx,s);const b=await lockBudgets(tx,s.workspaceId),c=await capture(tx,s,q,b);await assertCapacity(tx,s.workspaceId,b,c.upper);return asReview(c);
});}
async function byClient(tx:Sql,s:ExecutionSubject,q:ExecutionScope&{requestId:string},lock=false){
 const rows=await tx.query<Row>(`select * from zenith_execution.requests where workspace_id=$1 and project_id=$2 and environment_id=$3 and requested_by=$4 and request_id=$5`+(lock?' for update':''),[s.workspaceId,q.projectId,q.environmentId,s.actorId,q.requestId]);return rows[0];
}
export function requestExecution(db:Sql,s:ExecutionSubject,q:ExecutionIntentScope&{requestId:string;expectedMode:ExecutionMode;executionReviewToken:string}){
 return run(db,true,async tx=>{
 scoped(s,q);if(!uuid(q.requestId)||!hash(q.executionReviewToken)||!['customer-owned','zenith-managed'].includes(q.expectedMode))return deny('invalid_input');await member(tx,s);
 const intent=requestIntent(q);if(intent==='rollback'&&!id(q.priorRevisionId))return deny('invalid_input');
 const replay=(r:Row)=>r.intent===intent&&(intent!=='rollback'||r.rollback_from_deployment_id===q.currentDeploymentId&&r.restore_revision_id===q.priorRevisionId)&&r.mode===q.expectedMode&&r.review_digest===q.executionReviewToken?receipt(r):deny('review_changed');
 const old=await byClient(tx,s,q);if(old)return replay(old);
 const b=await lockBudgets(tx,s.workspaceId);const raced=await byClient(tx,s,q);if(raced)return replay(raced);
 if((await tx.query('select 1 from zenith_execution.requests where workspace_id=$1 and requested_by=$2 and request_id=$3',[s.workspaceId,s.actorId,q.requestId])).length)return deny('review_changed');
 const c=await capture(tx,s,q,b);if(c.mode!==q.expectedMode||c.reviewDigest!==q.executionReviewToken)return deny('review_changed');
 await assertCapacity(tx,s.workspaceId,b,c.upper);const {workspaceId:w,projectId:p,environmentId:e}=c.scope;
 if((await tx.query("select 1 from public.deployments where workspace_id=$1 and project_id=$2 and environment_id=$3 and (status in ('planning','awaiting_approval','applying','verifying','rolling_back')) limit 1",[w,p,e])).length)return deny('environment_busy');
 const d='dpl-'+randomUUID(),r='rev-'+randomUUID(),oid='op_'+randomUUID(),left=Math.floor(c.expiry-await dbNow(tx));
 if(left<60_000)return deny('policy_unavailable');
 const restoring=c.restore,approval=c.policyEvaluation.summary,ev=c.policyEvaluation.evaluation,req=ev.decision.approval;
 const input={executionProtocol:'explicit-v1',intent,deploymentId:d,revisionId:r,reviewDigest:c.reviewDigest,mode:c.mode,
 ...(restoring?{restoreRevisionId:restoring.lineage.priorRevisionId,retainedReceiptDigest:restoring.lineage.retainedReceiptDigest}:{})};
 const {operation}=await operations.create(tx,{id:oid,workspaceId:w,principal:{kind:'user',id:s.actorId,name:'Workspace member'},proposal:{capability:'deployment.deploy',scope:c.scope,
 input,summary:restoring?'Roll out the previously verified image and pinned configuration':'Deploy the reviewed single web service',details:[],risk:'high'},status:'proposed',approvalRequired:false,ttlMs:Math.min(7*86400000,left),workflowId:explicitWorkflowId(oid,c.recoveryEpoch)});
 const policy=await decisions.insert(tx,{workspaceId:w,operationId:oid,policyVersion:ev.evaluated.policyVersion,inputDigest:ev.evaluated.inputDigest,outcome:ev.decision.outcome,reasons:ev.decision.reasons,approval:req?{...req,separationOfDuties:true}:undefined,constraints:ev.decision.constraints});
 if(!await operations.transition(tx,{workspaceId:w,id:operation.id,from:['proposed'],to:approval?'awaiting_approval':'approved',patch:{policyDecisionId:policy.id,approvalRequired:!!approval}}))return deny('unconfirmed');
 if(!approval&&!await operations.transition(tx,{workspaceId:w,id:operation.id,from:['approved'],to:'queued'}))return deny('unconfirmed');
 const actor=JSON.stringify({type:'user',id:s.actorId,name:'Workspace member'});
 await tx.query(`insert into public.revisions(id,workspace_id,project_id,number,created_at,data) select $1,$2,$3,coalesce(max(number),0)+1,clock_timestamp(),
 jsonb_build_object('message','Explicit AWS deployment request','author',$4::text::jsonb) from public.revisions where workspace_id=$2 and project_id=$3`,[r,w,p,actor]);
 const copied=restoring?await tx.query(`insert into public.revision_manifests(revision_id,workspace_id,manifest) select $1,$2,manifest from public.revision_manifests where workspace_id=$2 and revision_id=$3 returning revision_id`,[r,w,restoring.lineage.priorRevisionId]):
 await tx.query(`insert into public.revision_manifests(revision_id,workspace_id,manifest) select $1,$2,data->'workingManifest' from public.projects where workspace_id=$2 and id=$3 returning revision_id`,[r,w,p]);
 if(copied.length!==1)return deny('review_changed');
 await tx.query(`insert into public.deployments(id,workspace_id,project_id,environment_id,revision_id,status,created_at,data) values($1,$2,$3,$4,$5,$9,clock_timestamp(),
 jsonb_strip_nulls(jsonb_build_object('executionProtocol','explicit-v1','executor','workflow','operationId',$6::text,'previousRevisionId',$7::text,'actor',$8::text::jsonb,
 'steps','[]'::jsonb,'outputs','[]'::jsonb,'changeSummary',$10::text)))`,[d,w,p,e,r,oid,c.previousRevisionId,actor,approval?'awaiting_approval':'planning',approval?'Waiting for another reviewer':restoring?'Queued to roll out the retained release':'Queued for reviewed AWS execution']);
 if(!(await tx.query('update public.environments set active_deployment_id=$1,version=version+1,updated_at=clock_timestamp() where workspace_id=$2 and project_id=$3 and id=$4 and version=$5 and active_deployment_id is null returning id',[d,w,p,e,c.environmentVersion])).length)return deny('review_changed');
 const [out]=await tx.query<Row>(`insert into zenith_execution.requests(operation_id,workspace_id,project_id,environment_id,deployment_id,revision_id,requested_by,request_id,
 mode,region,service_id,commit_sha,review_digest,source_digest,manifest_digest,target_digest,requirements_digest,config_digest,secret_set_digest,policy_digest,
 provider_policy_digest,previous_revision_id,project_version,environment_version,valid_until,upper_cost_milli_usd,review_until, intent,rollback_from_deployment_id,restore_revision_id,restore_operation_id,retained_artifact_digest,retained_approval_digest,approval_count,reviewer_role,state)
 select $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25::timestamptz,$26,$27::timestamptz,$28,$29,$30,$31,$32,$33,$34,$35,$36 where clock_timestamp()<least($25::timestamptz,$27::timestamptz) returning *`,
 [oid,w,p,e,d,r,s.actorId,q.requestId,c.mode,c.region,c.serviceId,c.commitSha,c.reviewDigest,c.sourceDigest,c.manifestDigest,c.targetDigest,c.configuration.requirementsDigest,c.configuration.configDigest,
 c.configuration.secretSetDigest,c.policyDigest,c.providerPolicyDigest,c.previousRevisionId,c.projectVersion,c.environmentVersion,new Date(c.expiry).toISOString(),c.upper,new Date(c.reviewUntil).toISOString(),intent,restoring?.lineage.currentDeploymentId??null,restoring?.lineage.priorRevisionId??null,restoring?.lineage.previousOperationId??null,restoring?.artifactDigest??null,restoring?.lineage.retainedReceiptDigest??null,approval?.requiredCount??0,approval?.minRole??null,approval?'approval_pending':'queued']);
 if(!out)return deny('review_changed');
 await touch(tx,w,p);return receipt(out);
 });}
export async function touch(tx:Sql,w:string,p:string){
 await tx.query(`insert into public.workspace_versions as v(workspace_id,version,touched_projects,updated_at) values($1,1,jsonb_build_array($2::text),clock_timestamp())
 on conflict(workspace_id) do update set version=v.version+1,touched_projects=excluded.touched_projects,updated_at=excluded.updated_at`,[w,p]);
}
export function readExecutionRequest(db:Sql,s:ExecutionSubject,q:ExecutionScope&{requestId:string}){return run(db,false,async tx=>{
 scoped(s,q);if(!uuid(q.requestId))return deny('invalid_input');await member(tx,s);const r=await byClient(tx,s,q);return r?receipt(r):deny('denied');
});}
export function cancelExecutionRequest(db:Sql,s:ExecutionSubject,q:ExecutionScope&{requestId:string}){return run(db,true,async tx=>{
 scoped(s,q);if(!uuid(q.requestId))return deny('invalid_input');await member(tx,s);const r=await byClient(tx,s,q,true);if(!r)return deny('denied');
 if(r.state==='cancelled')return receipt(r);
 if(r.state==='verified')return deny('needs_reconciliation');const params=[s.workspaceId,r.operation_id];
 const [native]=await tx.query<Row>('select status,started_at,lease_scope,fence_token from platform.operations where workspace_id=$1 and id=$2 for update',params);
 const untouched=native?.started_at===null&&native.lease_scope===null&&native.fence_token===null&&['awaiting_approval','approved','queued','expired'].includes(String(native.status))&&
 !(await tx.query('select 1 from platform.workflow_start_intents where workspace_id=$1 and operation_id=$2',params)).length&&
 !(await tx.query('select 1 from zenith_execution.stage_attempts where operation_id=$1',[r.operation_id])).length;
 if((!['approval_pending','queued','reconciliation_required'].includes(String(r.state)))||!untouched){
  if(r.state==='reconciliation_required')return receipt(r);
  const [updated]=await tx.query<Row>("update zenith_execution.requests set state='reconciliation_required',updated_at=clock_timestamp() where operation_id=$1 and state in('queued','starting','running') returning *",[r.operation_id]);
  if(!updated)return deny('needs_reconciliation');return receipt(updated);
 }
 if(native.status!=='expired'&&!await operations.transition(tx,{workspaceId:s.workspaceId,id:r.operation_id as string,from:['awaiting_approval','approved','queued'],to:'cancelled'}))return deny('needs_reconciliation');
 const de=await tx.query("update public.deployments set status='cancelled',ended_at=clock_timestamp(),version=version+1,updated_at=clock_timestamp() where workspace_id=$1 and project_id=$2 and environment_id=$3 and id=$4 and revision_id=$5 and data->>'executionProtocol'='explicit-v1' and ended_at is null returning id",[s.workspaceId,q.projectId,q.environmentId,r.deployment_id,r.revision_id]);
 const env=await tx.query('update public.environments set active_deployment_id=null,version=version+1,updated_at=clock_timestamp() where workspace_id=$1 and project_id=$2 and id=$3 and active_deployment_id=$4 and deployed_revision_id is not distinct from $5::text returning id',[s.workspaceId,q.projectId,q.environmentId,r.deployment_id,r.previous_revision_id]);
 if(de.length!==1||env.length!==1)return deny('needs_reconciliation');
 const [u]=await tx.query<Row>("update zenith_execution.requests set state='cancelled',updated_at=clock_timestamp() where operation_id=$1 and state in('approval_pending','queued','reconciliation_required') returning *",[r.operation_id]);
 if(!u)return deny('needs_reconciliation');await touch(tx,s.workspaceId,q.projectId);return receipt(u);
});}
