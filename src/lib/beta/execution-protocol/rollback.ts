/** DB-only authorization for one explicit rollback to the immediate previous verified release.
 * This is not permission to restore data, to select arbitrary historical bytes, or to reopen an old execution.
 */
import {digest} from '@/lib/controlplane/digest';
import type {Sql} from '@/lib/controlplane/types';
import {readCustomerPublishedOrigin} from '../customer-execution/origin';
import type {CustomerExecutionPolicy} from '../customer-execution/policy';
import {readRollbackCandidate} from '../trusted-release/recovery';
import {deny,hash,id,image,isObj,millis,sha,type Row} from './common';
import type {ExecutionMode,ExecutionIntentScope,ExecutionSubject,RollbackLineage} from './contracts';

export function requestIntent(q:ExecutionIntentScope){
 if(q.intent==='rollback'){
  if(!id(q.currentDeploymentId)||q.priorRevisionId!==undefined&&!id(q.priorRevisionId))return deny('invalid_input');
  return 'rollback';
 }
 if(q.intent!==undefined&&q.intent!=='deploy'||q.currentDeploymentId!==undefined||q.priorRevisionId!==undefined)return deny('invalid_input');
 return 'deploy';
}
export function storedLineage(r:Row):RollbackLineage|null{
 if(r.intent==='deploy')return null;
 if(r.intent!=='rollback'||!id(r.rollback_from_deployment_id)||!id(r.previous_revision_id)||!id(r.restore_revision_id)||!id(r.restore_operation_id)||
 !image(r.retained_artifact_digest)||!hash(r.retained_approval_digest))return deny('rollback_unavailable');
 return {currentDeploymentId:r.rollback_from_deployment_id,currentRevisionId:r.previous_revision_id,priorRevisionId:r.restore_revision_id,
 previousOperationId:r.restore_operation_id,retainedReceiptDigest:r.retained_approval_digest};
}
export async function rollbackInputs(tx:Sql,s:ExecutionSubject,q:ExecutionIntentScope,env:Row,mode:ExecutionMode,targetDigest:string,providerPolicyDigest:string,r?:Row,customer?:Pick<CustomerExecutionPolicy,'accountId'|'region'|'repositoryUri'|'digest'|'targetDigest'>|null){
 const retained=r?storedLineage(r):null;
 const currentDeploymentId=retained?.currentDeploymentId??q.currentDeploymentId,serving=env.deployed_revision_id;
 if(!id(currentDeploymentId)||!id(serving))return deny('rollback_unavailable');
 const [p]=await tx.query<Row>(`select operation_id,previous_revision_id from zenith_execution.requests where
  (workspace_id,project_id,environment_id,revision_id,deployment_id,mode,target_digest)=($1,$2,$3,$4,$5,$6,$7) and state='verified' for share`,
 [s.workspaceId,q.projectId,q.environmentId,serving,currentDeploymentId,mode,targetDigest]);
 if(!p||!id(p.previous_revision_id)||!id(p.operation_id)||p.previous_revision_id===serving||q.priorRevisionId!==undefined&&q.priorRevisionId!==p.previous_revision_id)return deny('rollback_unavailable');
 const proof=await readRollbackCandidate(tx,{workspaceId:s.workspaceId,projectId:q.projectId,environmentId:q.environmentId,actorId:s.actorId,
  servingRevisionId:serving,previousRevisionId:p.previous_revision_id,mode,targetDigest,...(r?{activeOperationId:String(r.operation_id)}:{})});
 if(!proof||proof.currentOperationId!==p.operation_id||proof.currentRevisionId!==serving||proof.previousRevisionId!==p.previous_revision_id||
 !id(proof.previousOperationId)||proof.currentOperationId===proof.previousOperationId||!image(proof.artifactDigest)||!sha(proof.commitSha)||!id(proof.serviceId)||
 ![proof.receiptDigest,proof.configDigest,proof.requirementsDigest,proof.secretSetDigest,proof.sourceDigest,proof.manifestDigest].every(hash)||
 proof.providerPolicyDigest!==providerPolicyDigest||proof.targetDigest!==targetDigest||!Number.isFinite(millis(proof.validUntil))||
 !Number.isInteger(proof.port)||proof.port<1||proof.port>65535||typeof proof.healthPath!=='string'||!proof.healthPath.startsWith('/')||
 ![proof.plainCount,proof.secretCount,proof.externalCount].every(v=>Number.isInteger(v)&&v>=0))return deny('rollback_unavailable');
 const [old]=await tx.query<Row>(`select rm.manifest from zenith_execution.requests q join public.revision_manifests rm on
 (rm.workspace_id,rm.revision_id)=(q.workspace_id,q.revision_id) where
 (q.workspace_id,q.project_id,q.environment_id,q.operation_id,q.revision_id,q.artifact_digest,q.service_id,q.commit_sha,q.source_digest,q.manifest_digest,q.config_digest,
 q.requirements_digest,q.secret_set_digest,q.target_digest,q.provider_policy_digest,q.mode)=($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
 and q.state='verified' for share of q,rm`,[s.workspaceId,q.projectId,q.environmentId,proof.previousOperationId,proof.previousRevisionId,proof.artifactDigest,proof.serviceId,proof.commitSha,proof.sourceDigest,
 proof.manifestDigest,proof.configDigest,proof.requirementsDigest,proof.secretSetDigest,proof.targetDigest,proof.providerPolicyDigest,mode]);
 if(!old||!isObj(old.manifest)||digest(old.manifest)!==proof.manifestDigest)return deny('rollback_unavailable');
 // Refuse an over-depth, detached or mismatched retained BYOC chain before reserving any budget,
 // and on every renewed stage. This is public provenance only; execution still rechecks both
 // original signed observations, current provider authority and the exact immutable ECR object.
 if(mode==='customer-owned'&&(!customer||customer.digest!==providerPolicyDigest||customer.targetDigest!==targetDigest||
  !await readCustomerPublishedOrigin(tx,{workspaceId:s.workspaceId,projectId:q.projectId,environmentId:q.environmentId,...proof,region:customer.region,accountId:customer.accountId,repositoryUri:customer.repositoryUri},
   {operationId:proof.previousOperationId,revisionId:proof.previousRevisionId},r?.operation_id===undefined?undefined:String(r.operation_id))))return deny('rollback_unavailable');
 const lineage:RollbackLineage={currentDeploymentId,currentRevisionId:serving,priorRevisionId:proof.previousRevisionId,previousOperationId:proof.previousOperationId,retainedReceiptDigest:proof.receiptDigest};
 if(retained&&(digest(lineage)!==digest(retained)||r?.retained_artifact_digest!==proof.artifactDigest))return deny('rollback_unavailable');
 return {lineage,artifactDigest:proof.artifactDigest,manifest:old.manifest,sourceDigest:proof.sourceDigest,commitSha:proof.commitSha,serviceId:proof.serviceId,
 configuration:{configDigest:proof.configDigest,requirementsDigest:proof.requirementsDigest,secretSetDigest:proof.secretSetDigest,validUntil:proof.validUntil,
 port:proof.port,healthPath:proof.healthPath,plainCount:proof.plainCount,secretCount:proof.secretCount,externalCount:proof.externalCount}};
}
