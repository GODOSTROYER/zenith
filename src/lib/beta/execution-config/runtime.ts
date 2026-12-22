/** Worker-only. No provider calls and no decrypted secrets. Reads are invalid
 * without a genuinely active Temporal/operation+stage fence and immutable revision. */
import type {Sql} from '@/lib/controlplane/types';
import {readAuthorizedStage} from '@/lib/beta/execution-protocol/stages';
import type {StageClaim} from '@/lib/beta/execution-protocol/contracts';
import {resolveConfigurationParts} from './private';
import {resolveRetainedConfigurationParts} from './retained';
import {storedEvidence} from '../release-intake/evidence';
import {digest} from '@/lib/controlplane/digest';

export async function resolveExecutionRuntime(tx:Sql,claim:StageClaim){
 try{
  if(!claim||!['provision','rollout'].includes(claim.stage))return null;
  const held=await readAuthorizedStage(tx,claim);if(!held||held.stage!==claim.stage)return null;
  const {workspaceId,projectId,environmentId,deploymentId,revisionId,operationId}=held;
  const rows=await tx.query<{mode:'customer-owned'|'zenith-managed';region:string;service_id:string;commit_sha:string;manifest:unknown;intent:'deploy'|'rollback';restore_revision_id:string|null;restore_operation_id:string|null}>(`
    select q.mode,q.region,q.service_id,q.commit_sha,rm.manifest,q.intent,q.restore_revision_id,q.restore_operation_id
    from zenith_execution.requests q join public.revision_manifests rm on (rm.workspace_id,rm.revision_id)=(q.workspace_id,q.revision_id)
    where (q.workspace_id,q.project_id,q.environment_id,q.deployment_id,q.revision_id,q.operation_id)=($1,$2,$3,$4,$5,$6)
    for share of q,rm`,[workspaceId,projectId,environmentId,deploymentId,revisionId,operationId]);
  if(rows.length!==1||rows[0].mode!==held.mode)return null;
  const x=rows[0],target=await storedEvidence.target(tx,{workspaceId,projectId,environmentId},held.mode);
  if(!target||target.target.kind!==held.mode||target.target.region!==x.region||digest({target:target.target,witness:target.digest})!==held.targetDigest)return null;
  const sc={workspaceId,projectId,environmentId,mode:x.mode,region:x.region,serviceId:x.service_id,commitSha:x.commit_sha,
    accountId:target.target.accountId,sourceDigest:held.sourceDigest,manifest:x.manifest};
  if(x.intent==='rollback'&&(!held.rollback||held.rollback.previousOperationId!==x.restore_operation_id||held.rollback.priorRevisionId!==x.restore_revision_id)||x.intent==='deploy'&&held.rollback)return null;
  const r=x.intent==='rollback'&&held.rollback?await resolveRetainedConfigurationParts(tx,sc,{operationId:held.rollback.previousOperationId,revisionId:held.rollback.priorRevisionId}):x.intent==='deploy'?await resolveConfigurationParts(tx,sc):null;
  if(!r?.ok||r.summary.requirementsDigest!==held.requirementsDigest||r.summary.configDigest!==held.configDigest||r.summary.secretSetDigest!==held.secretSetDigest)return null;
  return {...r.runtime,validUntil:new Date(Math.min(Date.parse(r.runtime.validUntil),Date.parse(held.validUntil))).toISOString()};
 }catch{return null;}
}
