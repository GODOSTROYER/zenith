/** Private evidence. A source URL, other tenant's signature, build success flag, SDK mutation
 * response, old operation, or a row inserted in the receipt table is not a deployment witness. */
import {z} from 'zod';
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import type {StageClaim,StageOutcome} from '../execution-protocol/contracts';
import {readAuthorizedStage} from '../execution-protocol/stages';
import {readHistoricSource} from '../execution-config/historic-source';
import {readCustomerExecutionPolicy,type CustomerExecutionPolicy as Policy} from './policy';
import {validationOutputSchema} from '../isolated-artifact/validation-contract';
import {confirmsCustomerValidation} from './validation';
import {envelope,confirmsObservers,type ObserverRole} from './attestation';
import type {StagedGithubSourceWitness as Source} from '@/lib/sources/github/release-source-witness';
const hash=z.string().regex(/^[a-f0-9]{64}$/),image=z.string().regex(/^sha256:[a-f0-9]{64}$/),ident=z.string().max(180).regex(/^[A-Za-z0-9][A-Za-z0-9.=_:-]*$/);
const version=z.string().max(200).regex(/^[a-zA-Z0-9._+=/-]+$/).refine(s=>!['latest','null'].includes(s.toLowerCase())&&!s.includes('..'));
const date=z.string().datetime({precision:3});
const base={claimDigest:hash,observedAt:date,validUntil:date};
const custody={...base,runtimeBase:z.union([z.literal('scratch'),image]),spoolVersion:z.string().max(128).regex(/^[A-Za-z0-9_.:-]+$/),validatorIsolation:hash,validation:validationOutputSchema,measuredProfile:hash,instanceId:z.string().regex(/^i-[a-f0-9]{17}$/),startedAt:date,destroyedAt:date,guestCredentials:z.literal('none'),egress:z.literal('mirror-only'),archiveDigest:hash,sourceVersion:version,repositoryId:ident,grantId:ident,grantVersion:z.number().int().positive(),commitSha:z.string().regex(/^[a-f0-9]{40}$/),
 contextDigest:hash,root:z.string().max(250),dockerfile:z.string().max(250),builderIdentity:ident,policyDigest:hash,jobId:hash,destructionId:hash,layoutDigest:image,
 byteLength:z.number().int().positive().max(64*1024*1024),imageDigest:image,platform:z.literal('linux/amd64'),logSeal:z.strictObject({objectDigest:hash,byteLength:z.number().int().positive().max(1048576)}).optional()};
const registered={...base,previousReceipt:hash,taskDefinitionArn:z.string().max(256),planDigest:hash,imageDigest:image};
export const customerEvidenceBody=z.discriminatedUnion('type',[
 z.strictObject({type:z.literal('isolated-oci'),...custody}),
 z.strictObject({type:z.literal('ecr-published'),...base,previousReceipt:hash,jobId:hash,layoutDigest:image,imageDigest:image,repositoryArn:z.string().max(340),repositoryUri:z.string().max(340),publicationId:hash,tag:ident}),
 z.strictObject({type:z.literal('task-registered'),...registered}),
 z.strictObject({type:z.literal('rollout-observed'),...registered,primaryDeploymentId:z.string().regex(/^ecs-svc\/[0-9]{1,32}$/),clusterArn:z.string().max(256),serviceArn:z.string().max(256),targetGroupArn:z.string().max(256),containerName:ident,port:z.number().int().min(1).max(65535)})
]);
type Body=z.infer<typeof customerEvidenceBody>;
const tags={build:'isolated-oci',publish:'ecr-published',provision:'task-registered',rollout:'rollout-observed'} as const;
type Stage=keyof typeof tags;
const signs:Record<Stage,readonly ObserverRole[]>={build:['source','isolation','destruction','validator'],publish:['registry'],provision:['runtime'],rollout:['runtime']};
export const customerScope=(c:StageClaim)=>({workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId});
export const customerClaimDigest=(c:StageClaim)=>digest(['customer-stage.v1',c]);
export const customerJobId=(c:StageClaim,p:Policy)=>digest(['customer-vm-job.v1',c.workspaceId,c.projectId,c.environmentId,c.operationId,c.revisionId,c.sourceDigest,c.targetDigest,p.qualificationDigest]);
export function customerTaskArn(p:Policy,arn:string){return arn.startsWith(p.familyArn+':')&&/^[1-9][0-9]{0,8}$/.test(arn.slice(p.familyArn.length+1));}
const stamp=(d:unknown)=>d instanceof Date?d.getTime():typeof d==='string'?Date.parse(d):NaN;
type Prior={receipt:string;body:Body};
export function validateCustomerObservation(c:StageClaim,p:Policy,source:Source,wire:unknown,prior:Prior|null,at:number,minTime:number=0):Prior|null{
 if(c.mode!=='customer-owned'||c.stage==='verify'||c.targetDigest!==p.targetDigest||c.providerPolicyDigest!==p.digest||p.scope.workspaceId!==c.workspaceId||p.scope.projectId!==c.projectId||p.scope.environmentId!==c.environmentId||digest(source)!==c.sourceDigest)return null;
 const e=envelope.safeParse(wire);if(!e.success)return null;const b=customerEvidenceBody.safeParse(e.data.body);if(!b.success)return null;
 const v=b.data;if(v.type!==tags[c.stage]||v.claimDigest!==customerClaimDigest(c)||!Number.isFinite(at)||!(Date.parse(v.observedAt)>=minTime&&Date.parse(v.observedAt)<=at&&at<Date.parse(v.validUntil)&&Date.parse(v.validUntil)<=Math.min(Date.parse(c.validUntil),Date.parse(p.validUntil))&&Date.parse(v.validUntil)-Date.parse(v.observedAt)<=30*60_000)||!confirmsObservers(e.data,p.observers,signs[c.stage]))return null;
 const j=customerJobId(c,p);
 if(v.type==='isolated-oci'){
  const start=Date.parse(v.startedAt),end=Date.parse(v.destroyedAt);
  if(!confirmsCustomerValidation(c,p,v)||v.measuredProfile!==digest(p.isolation)||start<minTime||end<start||end>Date.parse(v.observedAt)||end-start>(p.isolation.maxSeconds+30)*1000)return null;
  if(v.jobId!==j||v.builderIdentity!==p.isolatedBuilder.roleId||v.policyDigest!==p.builderPolicyDigest||v.repositoryId!==String(source.repositoryId)||v.grantId!==source.bindingId||v.grantVersion!==source.bindingVersion||v.commitSha!==source.commitSha||v.root!==source.root||v.dockerfile!==source.dockerfile||v.contextDigest!==source.contextDigest||v.destructionId===v.jobId)return null;
 }else{
  if(!prior||v.previousReceipt!==prior.receipt||v.imageDigest!==prior.body.imageDigest)return null;
  if(v.type==='ecr-published'){
   if(prior.body.type!=='isolated-oci'||v.jobId!==j||v.layoutDigest!==prior.body.layoutDigest||v.repositoryArn!==p.repositoryArn||v.repositoryUri!==p.repositoryUri||v.tag!=='z-'+j||v.publicationId!==digest(['customer-ecr.v1',j,p.repositoryArn,v.imageDigest]))return null;
  }else if(!customerTaskArn(p,v.taskDefinitionArn)||v.imageDigest!==c.artifactDigest)return null;
  else if(v.type==='task-registered'){if(prior.body.type!=='ecr-published')return null;}
  else if(prior.body.type!=='task-registered'||v.taskDefinitionArn!==prior.body.taskDefinitionArn||v.planDigest!==prior.body.planDigest||v.clusterArn!==p.clusterArn||v.serviceArn!==p.serviceArn||v.targetGroupArn!==p.targetGroupArn||v.containerName!==p.containerName||v.port!==p.port)return null;
 }
 return {receipt:digest(['customer-observation.v1',e.data]),body:v};
}
const frozenService=z.object({id:ident,source:z.object({type:z.literal('git'),repo:z.string(),ref:z.string().regex(/^[0-9a-f]{40}$/),dockerfile:z.string(),contextDir:z.string().optional(),contextDigest:hash})});
const frozenManifest=z.object({version:z.literal(1),services:z.array(frozenService).length(1)});
/** Used after readAuthorizedStage has locked the current operation + rechecked its active policy,
 * approval and retained compatibility. A normal import keeps one *current* staged witness; a
 * rollback must reconstruct the previous verified revision's exact source and check its STILL
 * active repo/App grant. Never fall back to a later draft or revive a revoked attachment. */
export async function readCustomerStageSource(tx:Sql,c:StageClaim,p:Pick<Policy,'region'|'accountId'|'digest'|'targetDigest'>){
 if(c.mode!=='customer-owned'||p.digest!==c.providerPolicyDigest||p.targetDigest!==c.targetDigest)return null;
 if(c.rollback){
  const b=c.rollback;if(!c.artifactDigest||!['provision','rollout','verify'].includes(c.stage)||c.previousRevisionId!==b.currentRevisionId||b.previousOperationId===c.operationId)return null;
  const rows=await tx.query<{service_id:string;commit_sha:string;manifest:unknown;manifest_digest:string}>(`select r.service_id,r.commit_sha,m.manifest,r.manifest_digest from zenith_execution.requests r
  join public.revision_manifests m on (m.workspace_id,m.revision_id)=(r.workspace_id,r.revision_id)
  where (r.workspace_id,r.project_id,r.environment_id,r.operation_id,r.deployment_id,r.revision_id,r.rollback_from_deployment_id,r.previous_revision_id,r.restore_operation_id,r.restore_revision_id,
  r.retained_approval_digest,r.retained_artifact_digest,r.artifact_digest,r.source_digest,r.provider_policy_digest,r.target_digest,r.config_digest,r.secret_set_digest,r.requirements_digest,r.region)=
  ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12,$13,$14,$15,$16,$17,$18,$19)
  and r.intent='rollback' and r.mode='customer-owned' and r.state='running' for share of r,m`,
  [c.workspaceId,c.projectId,c.environmentId,c.operationId,c.deploymentId,c.revisionId,b.currentDeploymentId,b.currentRevisionId,b.previousOperationId,b.priorRevisionId,b.retainedReceiptDigest,c.artifactDigest,c.sourceDigest,c.providerPolicyDigest,c.targetDigest,c.configDigest,c.secretSetDigest,c.requirementsDigest,p.region]);
  if(rows.length!==1)return null;const row=rows[0],m=frozenManifest.safeParse(row.manifest),s=m.success?m.data.services[0]:null;
  if(!s||s.id!==row.service_id||s.source.ref!==row.commit_sha||digest(row.manifest)!==row.manifest_digest)return null;
  const original=await readHistoricSource(tx,{workspaceId:c.workspaceId,projectId:c.projectId,environmentId:c.environmentId,serviceId:row.service_id,commitSha:row.commit_sha,sourceDigest:c.sourceDigest,manifest:row.manifest,mode:c.mode,region:p.region,accountId:p.accountId},
   {operationId:b.previousOperationId,revisionId:b.priorRevisionId},s.source);
  return original&&digest(original.witness)===c.sourceDigest&&original.expected.requirementsDigest===c.requirementsDigest&&original.expected.configDigest===c.configDigest&&original.expected.secretSetDigest===c.secretSetDigest?original.witness:null;
 }

 const rows=await tx.query<{witness:Source}>(`select w.witness from zenith_execution.requests r join platform.github_staged_source_witnesses w
 on (w.workspace_id,w.project_id,w.service_id,w.receipt_digest)=(r.workspace_id,r.project_id,r.service_id,r.source_digest)
 where (r.operation_id,r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id,r.mode,r.source_digest)=($1,$2,$3,$4,$5,$6,'customer-owned',$7) for share of w`,
 [c.operationId,c.workspaceId,c.projectId,c.environmentId,c.deploymentId,c.revisionId,c.sourceDigest]);
 const s=rows.length===1?rows[0].witness:null;return s&&digest(s)===c.sourceDigest?s:null;
}
export type CustomerRunContext={policy:Policy;source:Source;createdAt:number;now:number};
export async function readCustomerRunContext(tx:Sql,c:StageClaim):Promise<CustomerRunContext|null>{
 if(c.mode!=='customer-owned'||!await readAuthorizedStage(tx,c))return null;const p=await readCustomerExecutionPolicy(tx,customerScope(c));if(!p||p.digest!==c.providerPolicyDigest||p.targetDigest!==c.targetDigest)return null;
 const s=await readCustomerStageSource(tx,c,p);if(!s)return null;const [r]=await tx.query<{created_at:Date;now:Date}>('select created_at,clock_timestamp() as now from zenith_execution.stage_attempts where operation_id=$1 and stage=$2 and claim_id=$3::uuid and generation=$4 for share',[c.operationId,c.stage,c.claimId,c.generation]);
 if(!r||!Number.isFinite(stamp(r.created_at))||!Number.isFinite(stamp(r.now)))return null;return {policy:p,source:s,now:stamp(r.now),createdAt:stamp(r.created_at)};
}
export async function priorCustomerReceipt(tx:Sql,c:StageClaim,stage:Stage,ctx:CustomerRunContext):Promise<Prior|null>{
 if(c.rollback&&(stage==='build'||stage==='publish')){if(stage==='build')return null;
  const {readRetainedCustomerArtifact}=await import('./retained');return (await readRetainedCustomerArtifact(tx,c,ctx))?.proof??null;}
 // Retrieve ORIGINAL stage claim; prior stage's authority was explicitly completed, never reuse its claim as a current grant.
 const rows=await tx.query<{evidence:unknown;receipt_digest:string;request_digest:string;lease_until:Date;claim_id:string;generation:number;created_at:Date}>(
 `select o.evidence,o.receipt_digest,o.request_digest,s.lease_until,s.claim_id,s.generation,s.created_at from zenith_beta_customer.execution_observations o
 join zenith_execution.stage_attempts s using(operation_id,stage,claim_id,generation)
 where (o.operation_id,o.workspace_id,o.project_id,o.environment_id,o.deployment_id,o.revision_id,o.stage)=($1,$2,$3,$4,$5,$6,$7) and
 ((s.state='observed' and s.receipt_digest=o.receipt_digest) or (s.stage=$8 and s.claim_id=$9 and s.generation=$10 and s.state in('claimed','uncertain'))) for share of o,s`,
 [c.operationId,c.workspaceId,c.projectId,c.environmentId,c.deploymentId,c.revisionId,stage,c.stage,c.claimId,c.generation]);
 if(rows.length!==1)return null;const row=rows[0];const orig={...c,stage,claimId:row.claim_id,generation:row.generation,validUntil:new Date(stamp(row.lease_until)).toISOString(),artifactDigest:stage==='build'||stage==='publish'?null:c.artifactDigest};
 if(row.request_digest!==customerClaimDigest(orig))return null;
 const prev=stage==='build'?null:await priorCustomerReceipt(tx,c,stage==='publish'?'build':stage==='provision'?'publish':'provision',ctx);
 const evidence=validateCustomerObservation(orig,ctx.policy,ctx.source,row.evidence,prev,ctx.now,stamp(row.created_at));
 return evidence?.receipt===row.receipt_digest?evidence:null;
}
/** No public route invokes this. A separate trusted observer must have signed each purpose, never an AWS write acknowledgement. */
export async function recordCustomerObservation(tx:Sql,c:StageClaim,wire:unknown):Promise<StageOutcome>{
 const ctx=await readCustomerRunContext(tx,c);if(!ctx||c.stage==='verify')return {kind:'refused'};
 const prev=c.stage==='build'?null:await priorCustomerReceipt(tx,c,c.stage==='publish'?'build':c.stage==='provision'?'publish':'provision',ctx);
 const seen=validateCustomerObservation(c,ctx.policy,ctx.source,wire,prev,ctx.now,ctx.createdAt);if(!seen)return {kind:'refused'};
 await tx.query(`insert into zenith_beta_customer.execution_observations(operation_id,stage,claim_id,generation,workspace_id,project_id,environment_id,deployment_id,revision_id,request_digest,receipt_digest,evidence,immutable_claim)
 values($1,$2,$3::uuid,$4,$5,$6,$7,$8,$9,$10,$11,$12::text::jsonb,$13::text::jsonb) on conflict(operation_id,stage) do nothing`,
 [c.operationId,c.stage,c.claimId,c.generation,c.workspaceId,c.projectId,c.environmentId,c.deploymentId,c.revisionId,customerClaimDigest(c),seen.receipt,JSON.stringify(wire),JSON.stringify(c)]);
 const row=await priorCustomerReceipt(tx,c,c.stage,ctx);return row?.receipt===seen.receipt?{kind:'observed',receiptDigest:seen.receipt,...(c.stage==='publish'?{artifactDigest:seen.body.imageDigest}:{})}:{kind:'unknown'};
}
export async function verifyCustomerStageReceipt(tx:Sql,c:StageClaim,receiptDigest:string,artifactDigest?:string):Promise<boolean>{
 if(c.mode!=='customer-owned'||c.stage==='verify'||!hash.safeParse(receiptDigest).success)return false;
 const ctx=await readCustomerRunContext(tx,c);if(!ctx)return false;
 const row=await priorCustomerReceipt(tx,c,c.stage,ctx);return !!row&&row.receipt===receiptDigest&&(c.stage==='publish'?artifactDigest===row.body.imageDigest:artifactDigest===undefined);
}
export async function readCustomerServeTarget(tx:Sql,c:StageClaim){
 if(c.mode!=='customer-owned'||c.stage!=='verify'||!c.artifactDigest)return null;
 const ctx=await readCustomerRunContext(tx,c);if(!ctx)return null;const seen=await priorCustomerReceipt(tx,c,'rollout',ctx);
 if(!seen||seen.body.type!=='rollout-observed'||seen.body.imageDigest!==c.artifactDigest)return null;
 const p=ctx.policy,v=seen.body;return {mode:'customer-owned' as const,accountId:p.accountId,region:p.region,clusterArn:p.clusterArn,serviceArn:p.serviceArn,taskDefinitionArn:v.taskDefinitionArn,primaryDeploymentId:v.primaryDeploymentId,targetGroupArn:p.targetGroupArn,hostname:p.hostname,containerName:p.containerName,port:p.port,repositoryUri:p.repositoryUri,imageDigest:v.imageDigest,...(p.runtimeLogs?{runtimeLogs:p.runtimeLogs}:{})};
}
export async function readCustomerBuildLogTarget(tx:Sql,c:StageClaim){
 const ctx=await readCustomerRunContext(tx,c);if(!ctx)return null;
 const row=await priorCustomerReceipt(tx,c,'build',ctx);
 const v=row?.body;if(v?.type!=='isolated-oci'||!v.logSeal)return null;
 return {mode:'customer-owned' as const,accountId:ctx.policy.accountId,region:ctx.policy.region,jobId:v.jobId,observedAt:v.observedAt,imageDigest:v.imageDigest,logSeal:v.logSeal};
}
