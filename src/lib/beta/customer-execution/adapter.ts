import {customerWorkflowRef,customerStageAudience} from './workflow-ref';
/** No web/API entrypoint. A real provider write is not performed in a database transaction and
 * an ambiguous result never grants a second send. No fallback to privileged legacy CodeBuild. */
import {z} from 'zod';
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {repos,isOpenedPlatformDbHandle} from '@/lib/controlplane/db';
import {authorizeCustomerStageActivity} from '@/lib/platform/broker';
import {resolveExecutionRuntime} from '../execution-config/runtime';
import type {ExecutionStageAdapter,StageClaim,StageOutcome} from '../execution-protocol/contracts';
import {observedStart,nativeFence} from '../execution-protocol/worker-authority';
import {customerEgressQualified} from './egress';
import {readCustomerHostConfig,customerHost,type CustomerHost} from './host';
import {envelope,confirmsObservers} from './attestation';
import {customerClaimDigest,customerScope,customerTaskArn,customerJobId,readCustomerRunContext,priorCustomerReceipt,recordCustomerObservation,validateCustomerObservation,type CustomerRunContext as Ctx} from './evidence';
import {makeScopedNative} from './session';
import {readEcr,qualifiedCustomerRepository,readService,sendRollout,taskMatches,planFor,type OpenNative,type Runtime} from './native';
import type {TaskDefinition} from '@aws-sdk/client-ecs';
const no:StageOutcome={kind:'refused'},unknown:StageOutcome={kind:'unknown'},pending:StageOutcome={kind:'unchanged'};
const nowValid=(s:string,n:number,max:number)=>Number.isFinite(Date.parse(s))&&n<Date.parse(s)&&Date.parse(s)<=max;
const hex=z.string().regex(/^[a-f0-9]{64}$/),plain=z.string().max(256),ts=z.string().datetime({precision:3});
const meta={claimDigest:hex,observedAt:ts,validUntil:ts};
const detail=z.discriminatedUnion('type',[
 z.strictObject({...meta,type:z.literal('source-version'),jobId:hex,sourceDigest:hex,sourceBucket:plain,sourceKey:plain,runtimeBase:z.union([z.literal('scratch'),z.string().regex(/^sha256:[a-f0-9]{64}$/)]),sourceVersion:z.string().max(200).regex(/^[A-Za-z0-9._+=/-]+$/),archiveDigest:hex,byteLength:z.number().int().positive().max(32*1024*1024)}),
 z.strictObject({...meta,type:z.literal('task-description'),task:z.record(z.string(),z.unknown()),planDigest:hex,networkReviewDigest:hex,egressSetDigest:hex,
  previousDefinition:z.string().max(256).nullable(),previousDeployment:z.string().regex(/^ecs-svc\/[0-9]{1,32}$/).nullable(),previousRevision:z.string().max(160).nullable()})]);
export interface CustomerTestPorts{host:(c:StageClaim,ctx:Ctx)=>CustomerHost|Promise<CustomerHost>;native:(c:StageClaim,ctx:Ctx)=>OpenNative;}
export const egressSet=(r:Runtime)=>digest(['customer-runtime.egress.v1',r.egress]);
export const sourceObjectKey=(c:StageClaim)=>'zenith-customer/'+digest([c.workspaceId,c.projectId,c.environmentId,c.operationId,c.sourceDigest])+'/source.tgz';
export const requiredTags=(c:StageClaim)=>({'zenith:workspace':c.workspaceId,'zenith:project':c.projectId,'zenith:environment':c.environmentId});
const semantics=(s:Record<string,string|undefined>,need:Record<string,string>)=>Object.entries(need).every(([k,v])=>s[k]===v);
function decDetail(c:StageClaim,ctx:Ctx,v:unknown){
 const e=envelope.safeParse(v),n=Date.now();if(!e.success)return null;const d=detail.safeParse(e.data.body);if(!d.success)return null;const x=d.data;
 if(x.claimDigest!==customerClaimDigest(c)||Date.parse(x.observedAt)<ctx.createdAt||Date.parse(x.observedAt)>n||!nowValid(x.validUntil,n,Math.min(Date.parse(ctx.policy.validUntil),Date.parse(c.validUntil)))||!confirmsObservers(e.data,ctx.policy.observers,[x.type==='source-version'?'source':'runtime']))return null;
 if(x.type==='source-version'&&(x.jobId!==customerJobId(c,ctx.policy)||x.sourceDigest!==c.sourceDigest||x.sourceBucket!==ctx.policy.sourceBucket||x.sourceKey!==sourceObjectKey(c)||['null','latest'].includes(x.sourceVersion.toLowerCase())||x.sourceVersion.includes('..')||(x.runtimeBase!=='scratch'&&!ctx.policy.runtimeBases.some(b=>b.manifestDigest===x.runtimeBase))))return null;
 return x;
}
function customerRequest(c:StageClaim,ctx:Ctx,previous:string|null,r:Runtime|null,archive:Extract<z.infer<typeof detail>,{type:'source-version'}>|null){
 const p=ctx.policy,s=ctx.source,jobId=customerJobId(c,p);
 const request={protocol:'customer.aws.stage.v1',scope:customerScope(c),operationId:c.operationId,deploymentId:c.deploymentId,revisionId:c.revisionId,stage:c.stage,claimId:c.claimId,generation:c.generation,operationFence:c.operationFence,validUntil:c.validUntil,claimDigest:customerClaimDigest(c),previousReceipt:previous,accountId:p.accountId,region:p.region,providerPolicyDigest:p.digest,targetDigest:c.targetDigest,reviewDigest:c.reviewDigest,sourceDigest:c.sourceDigest,jobId};
 if(c.stage==='build'&&archive)return {...request,builder:{profile:p.builderProfile,identity:p.isolatedBuilder.roleId,policy:p.builderPolicyDigest,hardwareQualification:p.qualificationDigest,measurements:p.isolation,network:'mirror-only',credentialsInGuest:'none',validatorImage:p.validatorImage,runtimeBase:archive.runtimeBase},
  source:{repositoryId:s.repositoryId,grantId:s.bindingId,grantVersion:s.bindingVersion,commitSha:s.commitSha,root:s.root,dockerfile:s.dockerfile,contextDigest:s.contextDigest,bucket:archive.sourceBucket,key:archive.sourceKey,version:archive.sourceVersion,archiveDigest:archive.archiveDigest,byteLength:archive.byteLength}};
 if(c.stage==='publish')return {...request,repositoryArn:p.repositoryArn,tag:'z-'+jobId,publisherRoleId:p.publisher.roleId};
 if(c.stage==='provision'&&r&&c.artifactDigest)return {...request,planDigest:planFor(c,p,r),artifacts:{image:p.repositoryUri+'@'+c.artifactDigest},runtime:{clusterArn:p.clusterArn,serviceArn:p.serviceArn,family:p.taskFamily,container:p.containerName,port:p.port,taskExecutionRole:p.taskExecution.arn,taskRole:p.task.arn,...(p.runtimeLogs?{runtimeLogs:p.runtimeLogs}:{}),subnets:p.subnets,securityGroup:p.securityGroup,targetGroup:p.targetGroupArn,cpu:p.cpu,memory:p.memory,healthPath:r.healthPath,publicVariables:r.variables,secrets:r.secrets,egress:r.egress,...(r.egress.some(x=>x.kind==='supabase-auth')?{authGateway:p.authGateway}:{}),executionRolePermissions:p.permissionReviewDigest,networkReview:p.networkReviewDigest,tags:requiredTags(c)}};
 return null;
}
type Controls=CustomerTestPorts&{authorize:(c:StageClaim,write:boolean)=>Promise<{id:string;expiresAt:number}>;grantCurrent:(c:StageClaim,id:string,write:boolean)=>Promise<boolean>;context:(c:StageClaim)=>Promise<boolean>};
function create(db:Sql,ports:Controls):ExecutionStageAdapter{
 const act=async(c:StageClaim,send:boolean):Promise<StageOutcome>=>{
 try{
  if(c.mode!=='customer-owned'||c.stage==='verify'||!await ports.context(c))return no;
  const get=()=>db.tx(tx=>readCustomerRunContext(tx,c));const ctx=await get();if(!ctx)return no;const p=ctx.policy;
  const phase=c.stage;if(c.rollback&&(phase==='build'||phase==='publish'))return no;
  const already=await db.tx(tx=>priorCustomerReceipt(tx,c,phase,ctx));
  if(already)return {kind:'observed',receiptDigest:already.receipt,...(phase==='publish'?{artifactDigest:already.body.imageDigest}:{})};
  const prior=phase==='build'?null:await db.tx(tx=>priorCustomerReceipt(tx,c,phase==='publish'?'build':phase==='provision'?'publish':'provision',ctx));if(phase!=='build'&&!prior)return no;
  const now=async()=>{const q=await get();return !!q&&q.policy.digest===p.digest&&await ports.context(c);};
  const host=await ports.host(c,ctx),native=ports.native(c,ctx);let r:Runtime|null=null;
  const retained=c.rollback?await db.tx(async tx=>{const {readRetainedCustomerArtifact}=await import('./retained');return readRetainedCustomerArtifact(tx,c,ctx);}):null;
  if(c.rollback&&!retained)return no;const publishedBy=retained?.original??c;

  if(phase==='provision'||phase==='rollout'){r=c.rollback?await db.tx(async tx=>{const {readRollbackRuntimeForOperation}=await import('../trusted-release/recovery');return (await readRollbackRuntimeForOperation(tx,c))?.runtime??null;}):await db.tx(tx=>resolveExecutionRuntime(tx,c));if(!r||p.port!==r.port||!customerEgressQualified(p,r.egress))return no;}
  const claimOne=async()=>{const g=await ports.authorize(c,true);if(g.expiresAt<=Date.now()||!await ports.grantCurrent(c,g.id,true)||!await now())return false;
   return db.tx(async tx=>{if(!await readCustomerRunContext(tx,c))return false;return (await tx.query(
    'insert into zenith_beta_customer.execution_effects(operation_id,stage,claim_id,claim_digest) values($1,$2,$3::uuid,$4) on conflict do nothing returning stage',[c.operationId,c.stage,c.claimId,customerClaimDigest(c)])).length===1;});};
  let arch:Extract<z.infer<typeof detail>,{type:'source-version'}>|null=null;
  if(phase==='build'){if(send&&!await qualifiedCustomerRepository(p,native))return no;if(send&&Math.min(Date.parse(c.validUntil),Date.parse(p.validUntil))-Date.now()<(p.isolation.maxSeconds+30)*1000)return no;const d=decDetail(c,ctx,await host.detail(c));if(d?.type!=='source-version')return no;arch=d;}
  const request=customerRequest(c,ctx,prior?.receipt??null,r,arch);
  // The original signed tag still has to resolve TODAY to exactly the retained immutable OCI image;
  // never build, push or tag an image under the new rollback operation.
  if(c.rollback&&(!c.artifactDigest||!await readEcr(publishedBy,p,native,c.artifactDigest)))return no;
  if(send&&request&&await claimOne()){if(!await now())return no;await host.start(c,request);}
  // For rollout, only the exact native update is allowed. The current service must be dedicated to
  // the exact environment, and independently observed same predecessor or new operation-owned bootstrap.
  if(phase==='rollout'&&send){
   if(prior?.body.type!=='task-registered'||!r)return no;const desired=prior.body;
   const proof=decDetail(c,ctx,await host.detail(c));
   if(proof?.type!=='task-description'||proof.planDigest!==planFor(c,p,r)||proof.egressSetDigest!==p.egressSetDigest||proof.networkReviewDigest!==p.networkReviewDigest||proof.previousRevision!==c.previousRevisionId||!taskMatches(proof.task as TaskDefinition,p,desired.imageDigest,desired.taskDefinitionArn,r))return no;
   if(!await readEcr(publishedBy,p,native,desired.imageDigest)||!await now())return no;const s=await readService(p,native);if(!s)return no;
   const tags=Object.fromEntries((s.tags??[]).map(z=>[z.key,z.value]));if(!semantics(tags,requiredTags(c)))return no;
   const prim=s.deployments?.filter(x=>x.status==='PRIMARY');if(prim?.length!==1||prim[0].taskDefinition!==s.taskDefinition)return no;
   if(s.taskDefinition!==desired.taskDefinitionArn){
    if(prim[0].id!==proof.previousDeployment||s.taskDefinition!==proof.previousDefinition||!customerTaskArn(p,s.taskDefinition??''))return no;
    if(c.previousRevisionId===null){if(tags['zenith:provisioned-operation']!==c.operationId)return no;}
    else {
     const previous=await db.query<{evidence:unknown}>(`select o.evidence from zenith_beta_customer.execution_observations o join zenith_execution.requests q using(operation_id) join zenith_execution.stage_attempts s using(operation_id,stage,claim_id,generation)
      where (o.workspace_id,o.project_id,o.environment_id,o.revision_id,o.stage) = ($1,$2,$3,$4,'rollout') and q.state='verified' and s.state='observed' and o.receipt_digest=s.receipt_digest`,[c.workspaceId,c.projectId,c.environmentId,c.previousRevisionId]);
     if(previous.length!==1)return no;const old=envelope.safeParse(previous[0].evidence);if(!old.success||!confirmsObservers(old.data,p.observers,['runtime']))return no;
     const b=old.data.body as {taskDefinitionArn?:string;primaryDeploymentId?:string};if(b?.taskDefinitionArn!==s.taskDefinition||b.primaryDeploymentId!==prim[0].id)return no;
    }
    if(!await claimOne()||!await now())return unknown;
    if(!await sendRollout(p,native,desired.taskDefinitionArn,{taskDefinitionArn:s.taskDefinition!,primaryDeploymentId:prim[0].id!,tags:{...requiredTags(c),...(c.previousRevisionId===null?{'zenith:provisioned-operation':c.operationId}:{})}}))return no;
   }
  }
  const wire=await host.observe(c);
  if(!wire||typeof wire!=='object'||!('body' in wire))return pending;
  const proof=validateCustomerObservation(c,p,ctx.source,wire,prior,Date.now(),ctx.createdAt);if(!proof)return no;
  const b=proof.body;
  if(b.type==='isolated-oci'){
   if(!arch||b.sourceVersion!==arch.sourceVersion||b.archiveDigest!==arch.archiveDigest||b.runtimeBase!==arch.runtimeBase)return no;
   // The archive was parsed in a separately enrolled, credential-free sandbox. Never read or inflate guest output here.
  }else if(b.type==='ecr-published'){if(!await readEcr(publishedBy,p,native,b.imageDigest))return no;}
  else{
   if(!r||b.planDigest!==planFor(c,p,r)||!await readEcr(publishedBy,p,native,b.imageDigest))return no;
   const d=decDetail(c,ctx,await host.detail(c));if(d?.type!=='task-description'||d.planDigest!==b.planDigest||d.networkReviewDigest!==p.networkReviewDigest||d.egressSetDigest!==p.egressSetDigest||!taskMatches(d.task as TaskDefinition,p,b.imageDigest,b.taskDefinitionArn,r))return no;
   if(b.type==='rollout-observed'){const svc=await readService(p,native);if(!svc||!semantics(Object.fromEntries((svc.tags??[]).map(z=>[z.key,z.value])),requiredTags(c)))return no;
    const pr=svc.deployments?.filter(z=>z.status==='PRIMARY');if(svc.taskDefinition!==b.taskDefinitionArn||pr?.length!==1||pr[0].taskDefinition!==b.taskDefinitionArn||pr[0].id!==b.primaryDeploymentId)return no;}
  }
  if(!await now())return no;const out=await db.tx(tx=>recordCustomerObservation(tx,c,wire));
  if(out.kind==='observed'&&b.type==='isolated-oci'&&b.logSeal){
   try{const {recordSealedBuildJournal}=await import('../trusted-release/journal');await recordSealedBuildJournal(db,c,{...b.logSeal,jobId:b.jobId},await host.log(c,b.logSeal.byteLength));}catch{/* Optional logs cannot promote or block a stage. */}}
  return out;
 }catch{return unknown;}
 };
 return {execute:c=>act(c,true),observe:c=>act(c,false)};
}
function workerControls(db:Sql,workerIdentity:string){
 const ctx=async(c:StageClaim)=>{const {Context}=await import('@temporalio/activity');const a=Context.current().info;return !!a.workflowExecution?.workflowId&&a.workflowType==='explicitAwsReleaseWorkflow'&&a.activityType==='advanceExplicitRelease'&&db.tx(async tx=>!!await observedStart(tx,customerWorkflowRef(c),a.workflowExecution!.runId,a.workflowExecution!.workflowId)&&!!await nativeFence(tx,c,workerIdentity));};
 const authorize=(c:StageClaim,w:boolean)=>authorizeCustomerStageActivity(db,c,workerIdentity,w);
 const current=(c:StageClaim,id:string,write:boolean)=>db.tx(async tx=>{const r=await repos.grants.get(tx,c.workspaceId,id),needed=customerStageAudience(c,write);return r?.operationId===c.operationId&&r.capability===needed.capability&&r.audience===needed.audience&&await repos.grants.status(tx,c.workspaceId,id)==='active'&&!!await readCustomerRunContext(tx,c);});
 return {ctx,authorize,current};
}
export function createCustomerStageAdapterForWorker(db:Sql,workerIdentity:string):ExecutionStageAdapter|null{
 const cfg=readCustomerHostConfig();if(!cfg||!workerIdentity)return null;
 const {ctx,authorize,current}=workerControls(db,workerIdentity);
 return create(db,{context:ctx,authorize,grantCurrent:current,host:(_,v)=>customerHost(v.policy,cfg),native:(c,v)=>makeScopedNative(c,v.policy,{authorize:w=>authorize(c,w),current:(id,w)=>current(c,id,w),
  retainedTag:async()=>db.tx(async tx=>{if(!c.rollback)return null;const ctx=await readCustomerRunContext(tx,c);if(!ctx||ctx.policy.digest!==v.policy.digest)return null;
   const {readRetainedCustomerArtifact}=await import('./retained');const b=(await readRetainedCustomerArtifact(tx,c,ctx))?.proof.body;return b?.type==='ecr-published'?b.tag:null;}),
  external:async()=>{const row=await repos.connections.get(db,c.workspaceId,v.policy.connectionId);return row?.status==='verified'&&row.config.provider==='aws'&&row.config.mode==='aws_assume_role'&&row.config.accountId===v.policy.accountId&&row.config.region===v.policy.region?row.config.externalId??null:null;}})});
}
/** Local harness substitutes provider transport and workload identity only, not the current SQL start, source, policy,
 * holder, receipt, transaction, stage fence, or ledger. Never reachable from a production worker entrypoint. */
export function createIsolatedCustomerStageAdapter(db:Sql,workerIdentity:string,ports:CustomerTestPorts):ExecutionStageAdapter{
 if(process.env.NODE_ENV!=='test'||!workerIdentity)throw Error('Local test worker only');
 return create(db,{...ports,context:async c=>{if(!isOpenedPlatformDbHandle(db,'pglite')&&!(await import('../../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres')).ownedFixturePgEndpoint(db))return false;return db.tx(async tx=>!!await observedStart(tx,customerWorkflowRef(c))&&!!await nativeFence(tx,c,workerIdentity));},authorize:async c=>({id:c.claimId,expiresAt:Date.parse(c.validUntil)}),grantCurrent:async c=>!!await db.tx(tx=>readCustomerRunContext(tx,c))});
}

/** Strict local integration variant: retain the real canonical broker and genuine Temporal
 * activity; fixture-only substitution is limited to external provider transport. */
export function createBrokerBoundFixtureCustomerStageAdapter(db:Sql,workerIdentity:string,ports:CustomerTestPorts):ExecutionStageAdapter{
 if(process.env.NODE_ENV!=='test'||!workerIdentity)throw Error('Local test worker only');
 const owned=async()=>isOpenedPlatformDbHandle(db,'pglite')||!!(await import('../../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres')).ownedFixturePgEndpoint(db);
 const {ctx,authorize,current}=workerControls(db,workerIdentity);
 return create(db,{...ports,context:async c=>await owned()&&await ctx(c),authorize,grantCurrent:current});
}
