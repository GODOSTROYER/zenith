/** Historical evidence is checked at its recorded observation time. It is NOT current access.
 * The caller additionally requires a new authorized rollback, a fresh retained-data/compatibility
 * approval and a fresh read of the original exact ECR object before using the image. */
import type {Sql} from '@/lib/controlplane/types';
import type {StageClaim} from '../execution-protocol/contracts';
import {customerClaimDigest,validateCustomerObservation,type CustomerRunContext} from './evidence';
import {z} from 'zod';
const id=z.string().max(160).regex(/^[0-9A-Za-z][A-Za-z0-9_:.=-]*$/),hex=z.string().regex(/^[0-9a-f]{64}$/);
const oldClaim=z.strictObject({workspaceId:id,projectId:id,environmentId:id,operationId:id,deploymentId:id,revisionId:id,mode:z.literal('customer-owned'),
 stage:z.enum(['build','publish']),generation:z.number().int().positive(),claimId:z.string().uuid(),operationFence:z.number().int().positive(),reviewDigest:hex,sourceDigest:hex,targetDigest:hex,
 requirementsDigest:hex,configDigest:hex,secretSetDigest:hex,policyDigest:hex,providerPolicyDigest:hex,previousRevisionId:id.nullable(),artifactDigest:z.null(),validUntil:z.string().datetime({precision:3})});
type Old={stage:'build'|'publish';immutable_claim:unknown;evidence:unknown;receipt_digest:string;request_digest:string;created_at:Date;recorded_at:Date;lease_until:Date;generation:number;claim_id:string;deployment_id:string;review_digest:string;policy_digest:string;previous_revision_id:string|null};
const time=(d:unknown)=>d instanceof Date?d.getTime():typeof d==='string'?Date.parse(d):NaN;
export function retainedCustomerEvidence(c:StageClaim,ctx:CustomerRunContext,rows:readonly Old[]){
 const rb=c.rollback;if(!rb||c.mode!=='customer-owned'||!['provision','rollout','verify'].includes(c.stage)||!c.artifactDigest||!rb.retainedReceiptDigest||
 rb.previousOperationId===c.operationId||rb.currentRevisionId!==c.previousRevisionId||rb.priorRevisionId===rb.currentRevisionId||rows.length!==2||ctx.policy.digest!==c.providerPolicyDigest||ctx.policy.targetDigest!==c.targetDigest)return null;
 let prior:ReturnType<typeof validateCustomerObservation>=null,oldPublish:StageClaim|null=null;
 for(const [pos,row] of rows.entries()){
  const v=oldClaim.safeParse(row.immutable_claim),stage=pos===0?'build':'publish';if(!v.success)return null;const o=v.data;
  if(row.stage!==stage||o.stage!==stage||o.operationId!==rb.previousOperationId||o.revisionId!==rb.priorRevisionId||o.deploymentId!==row.deployment_id||o.deploymentId===rb.currentDeploymentId||o.reviewDigest!==row.review_digest||o.policyDigest!==row.policy_digest||o.previousRevisionId!==row.previous_revision_id||
  o.workspaceId!==c.workspaceId||o.projectId!==c.projectId||o.environmentId!==c.environmentId||o.sourceDigest!==c.sourceDigest||o.targetDigest!==c.targetDigest||
  o.providerPolicyDigest!==c.providerPolicyDigest||o.configDigest!==c.configDigest||o.requirementsDigest!==c.requirementsDigest||o.secretSetDigest!==c.secretSetDigest||
  row.claim_id!==o.claimId||row.generation!==o.generation||time(row.lease_until)!==Date.parse(o.validUntil)||customerClaimDigest(o)!==row.request_digest||!Number.isFinite(time(row.recorded_at))||time(row.recorded_at)>ctx.now)return null;
  prior=validateCustomerObservation(o,ctx.policy,ctx.source,row.evidence,prior,time(row.recorded_at),time(row.created_at));if(!prior||prior.receipt!==row.receipt_digest||prior.body.imageDigest!==c.artifactDigest)return null;
  oldPublish=o;
 }
 return prior?.body.type==='ecr-published'&&oldPublish?{original:oldPublish,proof:prior}:null;
}
export async function readRetainedCustomerArtifact(tx:Sql,c:StageClaim,ctx:CustomerRunContext){
 if(!c.rollback||!c.artifactDigest||!['provision','rollout','verify'].includes(c.stage))return null;
 const b=c.rollback;const rows=await tx.query<Old>(`select o.stage,o.immutable_claim,o.evidence,o.receipt_digest,o.request_digest,o.recorded_at,a.created_at,a.lease_until,a.generation,a.claim_id,
 old.deployment_id,old.review_digest,old.policy_digest,old.previous_revision_id
 from zenith_execution.requests cur join zenith_execution.requests old on (old.workspace_id,old.project_id,old.environment_id,old.operation_id,old.revision_id,old.mode,old.target_digest,old.provider_policy_digest,
 old.source_digest,old.config_digest,old.secret_set_digest,old.requirements_digest,old.artifact_digest)=(cur.workspace_id,cur.project_id,cur.environment_id,cur.restore_operation_id,cur.restore_revision_id,cur.mode,cur.target_digest,cur.provider_policy_digest,
 cur.source_digest,cur.config_digest,cur.secret_set_digest,cur.requirements_digest,cur.artifact_digest)
 join zenith_execution.publications pub on pub.operation_id=old.operation_id
 join zenith_beta_customer.execution_observations o on (o.workspace_id,o.project_id,o.environment_id,o.deployment_id,o.revision_id,o.operation_id)=(old.workspace_id,old.project_id,old.environment_id,old.deployment_id,old.revision_id,old.operation_id)
 join zenith_execution.stage_attempts a on (a.operation_id,a.stage,a.generation,a.claim_id,a.receipt_digest)=(o.operation_id,o.stage,o.generation,o.claim_id,o.receipt_digest)
 where (cur.workspace_id,cur.project_id,cur.environment_id,cur.operation_id,cur.deployment_id,cur.revision_id,cur.rollback_from_deployment_id,cur.previous_revision_id,cur.restore_operation_id,cur.restore_revision_id,cur.retained_artifact_digest,cur.retained_approval_digest)=($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
 and old.state='verified' and old.intent='deploy' and cur.state='running' and cur.intent='rollback' and cur.mode='customer-owned' and old.operation_id<>cur.operation_id and a.state='observed' and a.provenance='provider' and a.stage in('build','publish') order by o.stage for share of cur,old,o,a,pub`,
 [c.workspaceId,c.projectId,c.environmentId,c.operationId,c.deploymentId,c.revisionId,b.currentDeploymentId,b.currentRevisionId,b.previousOperationId,b.priorRevisionId,c.artifactDigest,b.retainedReceiptDigest]);
 return retainedCustomerEvidence(c,ctx,rows);
}
