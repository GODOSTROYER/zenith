/** Historical evidence is checked at its recorded observation time. It is NOT current access.
 * The caller additionally requires a new authorized rollback, a fresh retained-data/compatibility
 * approval and a fresh read of the original exact ECR object before using the image. */
import type {Sql} from '@/lib/controlplane/types';
import type {StageClaim} from '../execution-protocol/contracts';
import {customerClaimDigest,validateCustomerObservation,type CustomerRunContext} from './evidence';
import {z} from 'zod';
import {readCustomerPublishedOrigin,type PublishedRef} from './origin';
const id=z.string().max(160).regex(/^[0-9A-Za-z][A-Za-z0-9_:.=-]*$/),hex=z.string().regex(/^[0-9a-f]{64}$/);
const oldClaim=z.strictObject({workspaceId:id,projectId:id,environmentId:id,operationId:id,deploymentId:id,revisionId:id,mode:z.literal('customer-owned'),
 stage:z.enum(['build','publish']),generation:z.number().int().positive(),claimId:z.string().uuid(),operationFence:z.number().int().positive(),reviewDigest:hex,sourceDigest:hex,targetDigest:hex,
 requirementsDigest:hex,configDigest:hex,secretSetDigest:hex,policyDigest:hex,providerPolicyDigest:hex,previousRevisionId:id.nullable(),artifactDigest:z.null(),validUntil:z.string().datetime({precision:3})});
type Old={stage:'build'|'publish';immutable_claim:unknown;evidence:unknown;receipt_digest:string;request_digest:string;created_at:Date;recorded_at:Date;lease_until:Date;generation:number;claim_id:string;deployment_id:string;review_digest:string;policy_digest:string;previous_revision_id:string|null};
const time=(d:unknown)=>d instanceof Date?d.getTime():typeof d==='string'?Date.parse(d):NaN;
export function retainedCustomerEvidence(c:StageClaim,ctx:CustomerRunContext,rows:readonly Old[]){
 return c.rollback?verifyOriginal(c,ctx,rows,{operationId:c.rollback.previousOperationId,revisionId:c.rollback.priorRevisionId}):null;
}
function verifyOriginal(c:StageClaim,ctx:CustomerRunContext,rows:readonly Old[],origin:PublishedRef){
 const rb=c.rollback;if(!rb||c.mode!=='customer-owned'||!['provision','rollout','verify'].includes(c.stage)||!c.artifactDigest||!rb.retainedReceiptDigest||
 rb.previousOperationId===c.operationId||rb.currentRevisionId!==c.previousRevisionId||rb.priorRevisionId===rb.currentRevisionId||rows.length!==2||ctx.policy.digest!==c.providerPolicyDigest||ctx.policy.targetDigest!==c.targetDigest)return null;
 let prior:ReturnType<typeof validateCustomerObservation>=null,oldPublish:StageClaim|null=null;
 for(const [pos,row] of rows.entries()){
  const v=oldClaim.safeParse(row.immutable_claim),stage=pos===0?'build':'publish';if(!v.success)return null;const o=v.data;
  if(row.stage!==stage||o.stage!==stage||o.operationId!==origin.operationId||o.revisionId!==origin.revisionId||o.deploymentId!==row.deployment_id||o.deploymentId===rb.currentDeploymentId||o.reviewDigest!==row.review_digest||o.policyDigest!==row.policy_digest||o.previousRevisionId!==row.previous_revision_id||
  o.workspaceId!==c.workspaceId||o.projectId!==c.projectId||o.environmentId!==c.environmentId||o.sourceDigest!==c.sourceDigest||o.targetDigest!==c.targetDigest||
  o.providerPolicyDigest!==c.providerPolicyDigest||o.configDigest!==c.configDigest||o.requirementsDigest!==c.requirementsDigest||o.secretSetDigest!==c.secretSetDigest||
  row.claim_id!==o.claimId||row.generation!==o.generation||time(row.lease_until)!==Date.parse(o.validUntil)||customerClaimDigest(o)!==row.request_digest||!Number.isFinite(time(row.recorded_at))||time(row.recorded_at)>ctx.now)return null;
  prior=validateCustomerObservation(o,ctx.policy,ctx.source,row.evidence,prior,time(row.recorded_at),time(row.created_at));if(!prior||prior.receipt!==row.receipt_digest||prior.body.imageDigest!==c.artifactDigest)return null;
  oldPublish=o;
 }
 return prior?.body.type==='ecr-published'&&oldPublish?{original:oldPublish,proof:prior}:null;
}
export async function readRetainedCustomerArtifact(tx:Sql,c:StageClaim,ctx:CustomerRunContext){
 const b=c.rollback;if(!b||c.mode!=='customer-owned'||!c.artifactDigest||!['provision','rollout','verify'].includes(c.stage)||ctx.policy.digest!==c.providerPolicyDigest||ctx.policy.targetDigest!==c.targetDigest)return null;
 const current=await tx.query<{service_id:string;commit_sha:string;manifest_digest:string}>(`select cur.service_id,cur.commit_sha,cur.manifest_digest from zenith_execution.requests cur
 where (cur.workspace_id,cur.project_id,cur.environment_id,cur.operation_id,cur.deployment_id,cur.revision_id,cur.rollback_from_deployment_id,cur.previous_revision_id,cur.restore_operation_id,cur.restore_revision_id,cur.artifact_digest,cur.retained_artifact_digest,cur.retained_approval_digest,
 cur.source_digest,cur.config_digest,cur.secret_set_digest,cur.requirements_digest,cur.target_digest,cur.provider_policy_digest,cur.review_digest,cur.policy_digest,cur.region)=($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
 and cur.intent='rollback' and cur.mode='customer-owned' and cur.state='running' for share of cur`,
 [c.workspaceId,c.projectId,c.environmentId,c.operationId,c.deploymentId,c.revisionId,b.currentDeploymentId,b.currentRevisionId,b.previousOperationId,b.priorRevisionId,c.artifactDigest,b.retainedReceiptDigest,c.sourceDigest,c.configDigest,c.secretSetDigest,c.requirementsDigest,c.targetDigest,c.providerPolicyDigest,c.reviewDigest,c.policyDigest,ctx.policy.region]);
 if(current.length!==1||current[0].service_id!==ctx.source.serviceId||current[0].commit_sha!==ctx.source.commitSha)return null;
 const s={...c,artifactDigest:c.artifactDigest,serviceId:current[0].service_id,commitSha:current[0].commit_sha,manifestDigest:current[0].manifest_digest,region:ctx.policy.region,accountId:ctx.policy.accountId,repositoryUri:ctx.policy.repositoryUri},
 selected={operationId:b.previousOperationId,revisionId:b.priorRevisionId},origin=await readCustomerPublishedOrigin(tx,s,selected,c.operationId);
 if(!origin)return null;
 const rows=await tx.query<Old>(`select o.stage,o.immutable_claim,o.evidence,o.receipt_digest,o.request_digest,o.recorded_at,a.created_at,a.lease_until,a.generation,a.claim_id,
 old.deployment_id,old.review_digest,old.policy_digest,old.previous_revision_id
 from zenith_execution.requests old join zenith_beta_customer.execution_observations o on
 (o.workspace_id,o.project_id,o.environment_id,o.deployment_id,o.revision_id,o.operation_id)=(old.workspace_id,old.project_id,old.environment_id,old.deployment_id,old.revision_id,old.operation_id)
 join zenith_execution.stage_attempts a on (a.operation_id,a.stage,a.generation,a.claim_id,a.receipt_digest)=(o.operation_id,o.stage,o.generation,o.claim_id,o.receipt_digest)
 where (old.workspace_id,old.project_id,old.environment_id,old.operation_id,old.revision_id,old.deployment_id,old.artifact_digest)=($1,$2,$3,$4,$5,$6,$7)
 and old.state='verified' and old.intent='deploy' and old.mode='customer-owned' and a.state='observed' and a.provenance='provider' and a.stage in('build','publish') order by o.stage for share of old,o,a`,
 [c.workspaceId,c.projectId,c.environmentId,origin.operationId,origin.revisionId,origin.deploymentId,c.artifactDigest]);
 return verifyOriginal(c,ctx,rows,origin);
}
