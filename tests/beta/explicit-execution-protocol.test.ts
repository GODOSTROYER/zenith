/**
 * Exercise native product/controlplane schemas + exact source/target/config reader interfaces. The authority readers
 * here are synthetic (real separated grant/config/qualification integration is in the independent acceptance lane).
 * No provider, network, Temporal credential, git read, guest code, or real account permitted.
 */
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {migratePlatformDb,openPlatformDb,type PlatformDbHandle} from '@/lib/controlplane/db';
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import {START_CONFIG} from '@/lib/controlplane/db/repos/workflow-start-intents';
import {temporaryNativePostgres} from '../../scripts/ops/fixtures/beta-release-intake/temporary-postgres';
import {seedExecutionFixtureAuthority} from '../_support/execution-protocol-fixtures';
import {reviewExecutionRequest,requestExecution,cancelExecutionRequest,readExecutionRequest,reviewExecutionApproval,approveExecutionRequest} from '@/lib/beta/execution-protocol';
import {prepareExecutionStart} from '@/lib/beta/execution-protocol/worker-authority';
import {readAuthorizedStage,settleExecutionStage,takeExecutionStage} from '@/lib/beta/execution-protocol/stages';
import type {ExecutionRef,ExecutionReceipt,StageClaim} from '@/lib/beta/execution-protocol/contracts';
const h=vi.hoisted(()=>({commit:'4'.repeat(40),config:'1'.repeat(64),source:'2'.repeat(64),driver:'3'.repeat(64),verified:new Set<string>(),calls:0,customerPort:3000,externalCount:0,qualifiedEgress:false,allowSyntheticPromotion:false,rollbackProof:null as Record<string,unknown>|null}));
const region='ap-south-1',pin='4'.repeat(40),worker='release-worker',endpoint='5'.repeat(64);
const nativeBin=process.env.ZENITH_HELD_INTAKE_FIXTURE_PG_BIN;
type Scope={workspaceId:string;projectId:string;environmentId:string};
function target(s:Scope){return {target:{...s,kind:'customer-owned',region:'ap-south-1',accountId:'333333333333',bindingVersion:1,connectionId:'cloud'},digest:'6'.repeat(64),validUntil:'2098-01-01T00:00:00.000Z'};}
const targetDigest=(s:Scope)=>{const w=target(s);return digest({target:w.target,witness:w.digest});};
vi.mock('@/lib/sources/github/release-source-witness',()=>({readReviewedGithubSource:async()=>({ok:true,digest:h.source,witness:{commitSha:h.commit}})}));
vi.mock('@/lib/beta/release-intake/evidence',()=>({storedEvidence:{target:async(_:Sql,s:Scope,mode:string)=>mode==='customer-owned'?target(s):null}}));
vi.mock('@/lib/beta/customer-execution/policy',()=>({allowsCustomerExecutionEgress:async()=>h.qualifiedEgress,readCustomerExecutionPolicy:async(_:Sql,s:Scope)=>({accountId:'333333333333',region:'ap-south-1',repositoryUri:'333333333333.dkr.ecr.ap-south-1.amazonaws.com/fixture',port:h.customerPort,egressSetDigest:digest(['customer-runtime.egress.v1',[]]),digest:h.driver,targetDigest:targetDigest(s),validUntil:'2098-01-01T00:00:00.000Z'})}));
vi.mock('@/lib/beta/trusted-release/enrollment',()=>({readServingEnrollment:async()=>({digest:'0'.repeat(64),validUntil:'2098-01-01T00:00:00.000Z'})}));
vi.mock('@/lib/beta/execution-config',()=>({inspectExecutionConfiguration:async()=>({ok:true,requirementsDigest:'7'.repeat(64),configDigest:h.config,secretSetDigest:'8'.repeat(64),
 validUntil:'2098-01-01T00:00:00.000Z',port:3000,healthPath:'/ready',plainCount:0,secretCount:0,externalCount:h.externalCount})}));
vi.mock('@/lib/beta/customer-execution/origin',()=>({readCustomerPublishedOrigin:async(_:Sql,_scope:unknown,selected:{operationId:string;revisionId:string})=>({...selected,deploymentId:'isolated-original-deployment'})}));
vi.mock('@/lib/beta/trusted-release/recovery',()=>({readRollbackCandidate:async()=>h.rollbackProof}));
vi.mock('@/lib/beta/execution-evidence',()=>({verifyExecutionStageReceipt:async(tx:Sql,c:StageClaim,d:string)=>{
 if(!h.verified.has(d))return false;
 if(c.stage==='verify'&&h.allowSyntheticPromotion){
  const a=await tx.query('update public.environments set deployed_revision_id=$1,active_deployment_id=null,version=version+1 where workspace_id=$2 and project_id=$3 and id=$4 and active_deployment_id=$5 and deployed_revision_id is not distinct from $6::text returning id',[c.revisionId,c.workspaceId,c.projectId,c.environmentId,c.deploymentId,c.previousRevisionId]);
  const b=await tx.query("update public.deployments set status='succeeded',ended_at=clock_timestamp() where id=$1 and workspace_id=$2 and data->>'operationId'=$3 returning id",[c.deploymentId,c.workspaceId,c.operationId]);return a.length===1&&b.length===1;
 }
 return true;
}}));
let db:PlatformDbHandle,native:Awaited<ReturnType<typeof temporaryNativePostgres>>|undefined;
const sql=(name:string)=>readFileSync(new URL('../../supabase/migrations/'+name,import.meta.url),'utf8');
beforeAll(async()=>{
 if(nativeBin){native=await temporaryNativePostgres(nativeBin);db=native.db;}else db=await openPlatformDb({kind:'pglite',migrate:false});
 await db.exec("create role anon;create role authenticated;create role service_role bypassrls;");
 await migratePlatformDb(db);
 for(const f of ['0001_system_of_record.sql','0027_product_flush_atomic.sql','0041_explicit_execution.sql','0041_explicit_execution.sql'])await db.exec(sql(f));
},120000);
afterAll(async()=>{if(native)await native.cleanup();else await db?.close();});
async function setup(name:string,policy=true,w=name,slots=1){
 const s={workspaceId:w,actorId:'operator'},q={projectId:'prj-'+name,environmentId:'env-'+name},sc={workspaceId:w,...q};
 const manifest={version:1,services:[{id:'web',kind:'web',source:{type:'git',repo:'Test/repo',ref:pin,dockerfile:'Dockerfile',contextDir:'',contextDigest:'a'.repeat(64)}}],resources:[],routes:[],bindings:[]};
 await db.query('insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,$1) on conflict do nothing',[w]);
 await db.query("insert into public.members(id,workspace_id,role) values($1,$2,'admin') on conflict do nothing",[s.actorId,w]);
 await db.query('insert into public.projects(id,workspace_id,slug,name,data) values($1,$2,$1,$1,$3::text::jsonb)',[q.projectId,w,JSON.stringify({workingManifest:manifest})]);
 await db.query("insert into public.environments(id,workspace_id,project_id,class,connection_id,data) values($1,$2,$3,'sandbox','cloud',$4::text::jsonb)",[q.environmentId,w,q.projectId,JSON.stringify({region,managementMode:'zenith_managed',policies:{approvalRequired:false}})]);
 if(policy)await seedExecutionFixtureAuthority(db,{...sc,actorId:s.actorId,mode:'customer-owned',providerPolicyDigest:h.driver,targetDigest:targetDigest(sc),workerIdentity:worker,temporalNamespace:'test-release',endpointDigest:endpoint,workspaceSlots:slots});
 return {s,q,sc};
}
const ok=<T extends {ok:boolean}>(x:T):Extract<T,{ok:true}>=>{expect(x).toMatchObject({ok:true});if(!x.ok)throw Error('Refused');return x as Extract<T,{ok:true}>;};
const req=async(x:Awaited<ReturnType<typeof setup>>,reader:Sql=db)=>{const v=ok(await reviewExecutionRequest(reader,x.s,x.q));const cmd={...x.q,expectedMode:v.mode,executionReviewToken:v.executionReviewToken,requestId:randomUUID()};
 return {cmd,result:ok(await requestExecution(reader,x.s,cmd))};};
const reference=(x:Awaited<ReturnType<typeof setup>>,r:ExecutionReceipt):ExecutionRef=>({...x.sc,operationId:r.operationId,deploymentId:r.deploymentId,revisionId:r.revisionId});
async function recordStart(ref:ExecutionRef){
  // Test-only feed at the retained native SDK history boundary; real Temporal integration is independently exercised.
  const runId='01890bc3-12ef-7f23-8418-'+randomUUID().slice(-12),claimId=randomUUID(),startedAt=new Date().toISOString();const [o]=await db.query<{proposal_digest:string;input_digest:string;workflow_id:string;epoch:number}>('select proposal_digest,input_digest,workflow_id,recovery_epoch::integer epoch from platform.operations where workspace_id=$1 and id=$2',[ref.workspaceId,ref.operationId]);const b={proposalDigest:o.proposal_digest,inputDigest:o.input_digest,configDigest:digest(START_CONFIG),sourceDigest:digest({proposalDigest:o.proposal_digest,inputDigest:o.input_digest,argumentsDigest:digest(ref)}),format:'zenith.workflow-start.v1',kind:'explicitRelease',arguments:ref,argumentsDigest:digest(ref),workflowId:o.workflow_id,...(o.epoch>0?{recoveryEpoch:o.epoch}:{}),workflowType:'explicitAwsReleaseWorkflow',namespace:'test-release',taskQueue:'zenith-execution',endpointDigest:endpoint};
  await db.query("insert into platform.workflow_start_intents(workspace_id,operation_id,binding,binding_digest) values($1,$2,$3::text::jsonb,$4)",[ref.workspaceId,ref.operationId,JSON.stringify(b),digest(b)]);
  // Even the legacy Supabase broker role (with table INSERT/UPDATE and RLS bypass) cannot forge an explicit start.
  expect((await db.query<{allowed:boolean}>("select has_table_privilege('service_role','platform.workflow_start_intents','UPDATE') allowed"))[0].allowed).toBe(true);
  await expect(db.tx(async tx=>{
   await tx.query('set local role service_role');
   await tx.query("update platform.workflow_start_intents set phase='attempted',attempt_id=$3,attempted_at=clock_timestamp() where workspace_id=$1 and operation_id=$2",[ref.workspaceId,ref.operationId,claimId]);
  })).rejects.toThrow(/Private release issuer required/);
  await db.query("update platform.workflow_start_intents set phase='attempted',attempt_id=$3,attempted_at=clock_timestamp() where workspace_id=$1 and operation_id=$2",[ref.workspaceId,ref.operationId,claimId]);
  await db.query("update platform.workflow_start_intents set phase='acknowledged',run_id=$3,evidence_digest=$4,acknowledged_at=clock_timestamp(),observed_start_at=$5::timestamptz where workspace_id=$1 and operation_id=$2",[ref.workspaceId,ref.operationId,runId,digest({format:'zenith.workflow-start-readback.v1',bindingDigest:digest(b),attemptId:claimId,runId,startedAt}),startedAt]);
 return runId;
}
async function syntheticVerified(x:Awaited<ReturnType<typeof setup>>,imageDigest:string){
 const {result}=await req(x),ref=reference(x,result);ok(await prepareExecutionStart(db,ref,worker));const runId=await recordStart(ref);
 const proof='e'.repeat(64);h.verified.add(proof);
 for(const stage of ['build','publish','provision','rollout','verify'] as const){
  const a=ok(await takeExecutionStage(db,ref,stage,worker,runId));if(a.action!=='execute')throw Error('Expected new send on ordinary deploy fixture');
  expect(ok(await settleExecutionStage(db,a.claim,{kind:'observed',receiptDigest:proof,...(stage==='publish'?{artifactDigest:imageDigest}:{})})).status).toBe('observed');
 }return ref;
}
describe('Native explicit execution admission and ordered, non-replaying release protocol',()=>{
 it('an ordinary worker or legacy global recovery path cannot start a new explicit cloud stage when the global relay is off',async()=>{
   const actual=process.env.ZENITH_EXPLICIT_EXECUTION_RELAY;delete process.env.ZENITH_EXPLICIT_EXECUTION_RELAY;
   const ref={workspaceId:'no',projectId:'no',environmentId:'no',operationId:'no',revisionId:'no',deploymentId:'no'};
   try{
    const {createExplicitReleaseActivities}=await import('@/lib/beta/execution-protocol/activities');
    const {startWorkflowIntent}=await import('@/lib/workflows/start-intent');
    expect(await createExplicitReleaseActivities(db,worker).advanceExplicitRelease({ref,stage:'build'})).toBe('reconciliation_required');
    await expect(startWorkflowIntent('explicitRelease',ref)).rejects.toThrow();
   }finally{if(actual===undefined)delete process.env.ZENITH_EXPLICIT_EXECUTION_RELAY;else process.env.ZENITH_EXPLICIT_EXECUTION_RELAY=actual;}
 });
 it('denies empty operator admission; review never creates a product release or an operation',async()=>{
  const x=await setup('absent',false);expect((await reviewExecutionRequest(db,x.s,x.q)).ok).toBe(false);
  const y=await setup('first');expect(ok(await reviewExecutionRequest(db,y.s,y.q))).toMatchObject({mode:'customer-owned',region,previousRevisionId:null,configuration:{plainCount:0}});
  expect(await db.query("select id from platform.operations where workspace_id=$1",[y.s.workspaceId])).toHaveLength(0);
  expect(await db.query("select id from public.deployments where workspace_id=$1",[y.s.workspaceId])).toHaveLength(0);
 });
 it('pins config, mode, policy, enrollment and operator funds before an atomic request; supports exact idempotent replay but not another tenant or request',async()=>{
  const x=await setup('replay'),p=ok(await reviewExecutionRequest(db,x.s,x.q));const cmd={...x.q,expectedMode:p.mode,executionReviewToken:p.executionReviewToken,requestId:randomUUID()};
  h.config='b'.repeat(64);expect(await requestExecution(db,x.s,cmd)).toMatchObject({code:'review_changed'});h.config='1'.repeat(64);
  expect(await requestExecution(db,x.s,{...cmd,expectedMode:'zenith-managed'})).toMatchObject({code:'review_changed'});
  const r=ok(await requestExecution(db,x.s,cmd));expect(r.state).toBe('queued');expect(await requestExecution(db,x.s,cmd)).toEqual(r);
  expect(await readExecutionRequest(db,x.s,cmd)).toEqual(r);
  expect((await readExecutionRequest(db,{...x.s,actorId:'other'},cmd)).ok).toBe(false);
  expect(await db.query('select id from public.deployments where workspace_id=$1',[x.s.workspaceId])).toHaveLength(1);
  expect(await db.query('select 1 from platform.workflow_start_intents where workspace_id=$1',[x.s.workspaceId])).toHaveLength(0);
  expect(ok(await cancelExecutionRequest(db,x.s,cmd)).state).toBe('cancelled');expect(ok(await cancelExecutionRequest(db,x.s,cmd)).state).toBe('cancelled');
  expect((await db.query('select deployed_revision_id,active_deployment_id from public.environments where id=$1',[x.q.environmentId]))[0]).toEqual({deployed_revision_id:null,active_deployment_id:null});
 });
 it('a source with external dependencies must have a separately qualified exact egress policy before queueing',async()=>{
   const x=await setup('external');
   h.customerPort=8080;try{expect(await reviewExecutionRequest(db,x.s,x.q)).toEqual({ok:false,code:'configuration_unavailable'});}finally{h.customerPort=3000;}
   h.externalCount=1;try{
    expect(await reviewExecutionRequest(db,x.s,x.q)).toEqual({ok:false,code:'egress_unavailable'});
    expect(await db.query('select 1 from platform.operations where workspace_id=$1',[x.s.workspaceId])).toHaveLength(0);
    h.qualifiedEgress=true;
    expect(ok(await reviewExecutionRequest(db,x.s,x.q)).configuration.externalCount).toBe(1);
    // Positive review still has no cloud or execution side effect.
    expect(await db.query('select 1 from zenith_execution.requests where workspace_id=$1',[x.s.workspaceId])).toHaveLength(0);
   }finally{h.externalCount=0;h.qualifiedEgress=false;}
 });
 it('a reconciler hold can release a never-started request only after the row, native operation and effect history prove no send',async()=>{
   const x=await setup('held-before-start'),{cmd,result}=await req(x);
   await db.query("update zenith_execution.requests set state='reconciliation_required' where operation_id=$1",[result.operationId]);
   expect(ok(await cancelExecutionRequest(db,x.s,cmd)).state).toBe('cancelled');
   expect((await db.query("select status,started_at from platform.operations where id=$1",[result.operationId]))[0]).toEqual({status:'cancelled',started_at:null});
 });
 it('the canonical staging policy requires a second eligible human; no start, self-approval, foreign reviewer or stale token can create authority',async()=>{
   const x=await setup('canonical-approval');await db.query("update public.environments set class='staging' where id=$1",[x.q.environmentId]);
   const rr=ok(await reviewExecutionRequest(db,x.s,x.q));expect(rr.approval).toMatchObject({requiredCount:1,separateReviewer:true});
   const {cmd,result}=await req(x),ref=reference(x,result);expect(result.state).toBe('approval_pending');
   expect(await prepareExecutionStart(db,ref,worker)).toMatchObject({ok:false,code:'approval_required'});
   const q={...x.q,operationId:result.operationId};expect(await reviewExecutionApproval(db,x.s,q)).toMatchObject({ok:false,code:'denied'});
   const approver={workspaceId:x.s.workspaceId,actorId:'different-admin'};
   await db.query("insert into public.members(id,workspace_id,role) values($1,$2,'admin')",[approver.actorId,approver.workspaceId]);
   expect(await reviewExecutionApproval(db,approver,q)).toMatchObject({ok:false,code:'denied'});
   await db.query("insert into zenith_execution.enrollments(workspace_id,actor_id,version,enabled,valid_until) values($1,$2,1,true,clock_timestamp()+interval '1 hour')",[approver.workspaceId,approver.actorId]);
   const v=ok(await reviewExecutionApproval(db,approver,q));expect(v).toMatchObject({requestId:cmd.requestId,deploymentId:result.deploymentId});expect(v.executionReviewToken).not.toBe(cmd.executionReviewToken);
   expect(await approveExecutionRequest(db,approver,{...q,executionReviewToken:cmd.executionReviewToken})).toMatchObject({ok:false,code:'review_changed'});
   expect(await approveExecutionRequest(db,approver,{...q,executionReviewToken:'a'.repeat(64)})).toMatchObject({ok:false,code:'review_changed'});
   const approvalCmd={...q,executionReviewToken:v.executionReviewToken};
   const accepted=ok(await approveExecutionRequest(db,approver,approvalCmd));expect(accepted.state).toBe('queued');
   expect(await approveExecutionRequest(db,approver,approvalCmd)).toEqual(accepted);
   expect(await db.query('select 1 from platform.approvals where operation_id=$1',[ref.operationId])).toHaveLength(1);
   ok(await prepareExecutionStart(db,ref,worker));
   expect((await db.query("select consumed_at is not null as consumed from platform.approvals where workspace_id=$1 and operation_id=$2",[x.s.workspaceId,ref.operationId]))[0]).toEqual({consumed:true});
   const runId=await recordStart(ref);
   // No revival of the already consumed review after an otherwise identical enrollment is withdrawn and reissued.
   await db.query("update zenith_execution.enrollments set version=version+1,enabled=false where workspace_id=$1 and actor_id=$2",[approver.workspaceId,approver.actorId]);
   expect(await takeExecutionStage(db,ref,'build',worker,runId)).toMatchObject({ok:false,code:'approval_required'});
   await db.query("update zenith_execution.enrollments set version=version+1,enabled=true where workspace_id=$1 and actor_id=$2",[approver.workspaceId,approver.actorId]);
   expect(await takeExecutionStage(db,ref,'build',worker,runId)).toMatchObject({ok:false,code:'approval_required'});
   expect(await db.query('select 1 from zenith_execution.stage_attempts where operation_id=$1',[ref.operationId])).toHaveLength(0);
   expect((await approveExecutionRequest(db,approver,approvalCmd)).ok).toBe(false);
 });
 it('refuses production approval, another worker and source drift; a started cancellation retains the reservation',async()=>{
  const x=await setup('cancel-running');await db.query("update public.environments set class='production' where id=$1",[x.q.environmentId]);
  expect(await reviewExecutionRequest(db,x.s,x.q)).toMatchObject({code:'approval_required'});await db.query("update public.environments set class='sandbox' where id=$1",[x.q.environmentId]);
  const {cmd,result}=await req(x),ref=reference(x,result);
  expect(await prepareExecutionStart(db,ref,'wrong-worker')).toMatchObject({code:'denied'});
  h.source='9'.repeat(64);expect(await prepareExecutionStart(db,ref,worker)).toMatchObject({code:'review_changed'});h.source='2'.repeat(64);
  expect(ok(await prepareExecutionStart(db,ref,worker)).operationFence).toBeGreaterThan(0);
  expect(ok(await cancelExecutionRequest(db,x.s,cmd)).state).toBe('reconciliation_required');
  expect((await takeExecutionStage(db,ref,'build',worker,randomUUID())).ok).toBe(false);
  expect((await db.query('select active_deployment_id from public.environments where id=$1',[ref.environmentId]))[0].active_deployment_id).toBe(ref.deploymentId);
 });
 it('cannot use a queued row, arbitrary known run id, or a rehearsal to obtain a stage effect; no acknowledged Temporal history means no build',async()=>{
  const x=await setup('await-start'),{result}=await req(x),ref=reference(x,result);
  expect((await takeExecutionStage(db,ref,'build',worker,randomUUID())).ok).toBe(false);
  ok(await prepareExecutionStart(db,ref,worker));
  expect(await takeExecutionStage(db,ref,'build',worker,randomUUID())).toEqual({ok:true,action:'await_start'});
  expect((await db.query('select 1 from zenith_execution.stage_attempts where operation_id=$1',[ref.operationId])).length).toBe(0);
 });
 it('under a synthetic retained Temporal identity: exactly one stage send, observation-only on redelivery, no promotion on a fabricated digest',async()=>{
  const x=await setup('once'),{result}=await req(x),ref=reference(x,result);ok(await prepareExecutionStart(db,ref,worker));
  const runId=await recordStart(ref);
  expect((await takeExecutionStage(db,ref,'build',worker,randomUUID())).ok).toBe(false);
  expect((await takeExecutionStage(db,ref,'provision',worker,runId)).ok).toBe(false);
  const first=ok(await takeExecutionStage(db,ref,'build',worker,runId));if(first.action!=='execute')throw Error('missing first claim');
  expect((await db.tx(tx=>readAuthorizedStage(tx,first.claim)))).toEqual(first.claim);
  expect(await takeExecutionStage(db,ref,'build',worker,runId)).toEqual({ok:true,action:'observe',claim:first.claim});
  const spoof='e'.repeat(64);expect((await settleExecutionStage(db,first.claim,{kind:'observed',receiptDigest:spoof})).ok).toBe(false);
  expect((await takeExecutionStage(db,ref,'publish',worker,runId)).ok).toBe(false);
  h.verified.add(spoof);expect(ok(await settleExecutionStage(db,first.claim,{kind:'observed',receiptDigest:spoof})).status).toBe('observed');
  const publishing=ok(await takeExecutionStage(db,ref,'publish',worker,runId));if(publishing.action!=='execute')throw Error('missing publish');
  expect((await settleExecutionStage(db,publishing.claim,{kind:'observed',receiptDigest:spoof})).ok).toBe(false);
  expect((await takeExecutionStage(db,ref,'rollout',worker,runId)).ok).toBe(false);
  const artifact='sha256:'+'a'.repeat(64);
  expect(ok(await settleExecutionStage(db,publishing.claim,{kind:'observed',receiptDigest:spoof,artifactDigest:artifact})).status).toBe('observed');
  for(const stage of ['provision','rollout'] as const){
   const a=ok(await takeExecutionStage(db,ref,stage,worker,runId));if(a.action!=='execute')throw Error('missing stage');
   expect(a.claim.artifactDigest).toBe(artifact);expect(ok(await settleExecutionStage(db,a.claim,{kind:'observed',receiptDigest:spoof})).status).toBe('observed');
  }
  const final=ok(await takeExecutionStage(db,ref,'verify',worker,runId));if(final.action!=='execute')throw Error('missing verify');
  // Even an incorrectly optimistic synthetic validator cannot finish the operation without the independent truthful pointer CAS.
  expect(await settleExecutionStage(db,final.claim,{kind:'observed',receiptDigest:spoof})).toMatchObject({ok:false,code:'needs_reconciliation'});
  expect((await db.query('select deployed_revision_id,active_deployment_id from public.environments where id=$1',[ref.environmentId]))[0]).toEqual({deployed_revision_id:null,active_deployment_id:ref.deploymentId});
  expect((await db.query("select state,receipt_digest from zenith_execution.stage_attempts where operation_id=$1 and stage='verify'",[ref.operationId]))[0]).toEqual({state:'claimed',receipt_digest:null});
  h.verified.clear();
 });
 it('restores only an immediately prior verified revision with an intact independent retained-artifact/secret/policy decision; no build or publish effect on rollback',async()=>{
   const x=await setup('restore',true,'restore',4),oldDigest='sha256:'+'a'.repeat(64),newDigest='sha256:'+'b'.repeat(64);
   const restoreQuery=(deploymentId:string)=>({...x.q,currentDeploymentId:deploymentId,intent:'rollback' as const});
   h.allowSyntheticPromotion=true;
   try{
    expect((await reviewExecutionRequest(db,x.s,restoreQuery('unknown'))).ok).toBe(false);
    const first=await syntheticVerified(x,oldDigest);
    // The ordinary mutable working revision changes independently; restoration copies the immutable older revision.
    h.commit='5'.repeat(40);h.source='f'.repeat(64);h.config='d'.repeat(64);
    await db.query("update public.projects set data=jsonb_set(jsonb_set(data,'{workingManifest,services,0,name}',to_jsonb('changed-name'::text)),'{workingManifest,services,0,source,ref}',to_jsonb($2::text)),version=version+1 where id=$1",[x.q.projectId,h.commit]);
    const latest=await syntheticVerified(x,newDigest);
    const q=restoreQuery(latest.deploymentId);
    expect(await reviewExecutionRequest(db,x.s,q)).toMatchObject({ok:false,code:'rollback_unavailable'});
    const [old]=await db.query<Record<string,string>>('select * from zenith_execution.requests where operation_id=$1',[first.operationId]);
    const retained={currentOperationId:latest.operationId,currentRevisionId:latest.revisionId,previousOperationId:first.operationId,previousRevisionId:first.revisionId,
     artifactDigest:oldDigest,receiptDigest:'e'.repeat(64),providerPolicyDigest:old.provider_policy_digest,targetDigest:old.target_digest,
     serviceId:old.service_id,commitSha:old.commit_sha,sourceDigest:old.source_digest,manifestDigest:old.manifest_digest,configDigest:old.config_digest,
     requirementsDigest:old.requirements_digest,secretSetDigest:old.secret_set_digest,validUntil:'2098-01-01T00:00:00.000Z',port:3000,healthPath:'/ready',plainCount:0,secretCount:0,externalCount:0};
    h.rollbackProof=retained;const v=ok(await reviewExecutionRequest(db,x.s,q));expect(v.source.commitSha).toBe(pin);expect(v.source.commitSha).not.toBe(h.commit);expect(v.rollback).toEqual({currentDeploymentId:latest.deploymentId,currentRevisionId:latest.revisionId,priorRevisionId:first.revisionId});
    const cmd={...q,priorRevisionId:first.revisionId,requestId:randomUUID(),expectedMode:v.mode,executionReviewToken:v.executionReviewToken};
    expect((await requestExecution(db,x.s,{...cmd,priorRevisionId:latest.revisionId})).ok).toBe(false);
    const result=ok(await requestExecution(db,x.s,cmd));expect(result.revisionId).not.toBe(first.revisionId);const ref=reference(x,result);
    const [m]=await db.query('select a.manifest=b.manifest equal from public.revision_manifests a,public.revision_manifests b where a.revision_id=$1 and b.revision_id=$2',[ref.revisionId,first.revisionId]);expect(m.equal).toBe(true);
    h.rollbackProof=null;expect((await prepareExecutionStart(db,ref,worker)).ok).toBe(false);h.rollbackProof=retained;ok(await prepareExecutionStart(db,ref,worker));const runId=await recordStart(ref);
    for(const stage of ['build','publish'] as const)expect(await takeExecutionStage(db,ref,stage,worker,runId)).toEqual({ok:true,action:'retained'});
    expect(await db.query("select stage,provenance from zenith_execution.stage_attempts where operation_id=$1 order by generation",[ref.operationId])).toEqual([{stage:'build',provenance:'retained'},{stage:'publish',provenance:'retained'}]);
    const a=ok(await takeExecutionStage(db,ref,'provision',worker,runId));if(a.action!=='execute')throw Error('Fresh provision required');
    expect(a.claim).toMatchObject({artifactDigest:oldDigest,rollback:{previousOperationId:first.operationId,priorRevisionId:first.revisionId}});
    expect((await db.query('select deployed_revision_id from public.environments where id=$1',[ref.environmentId]))[0].deployed_revision_id).toBe(latest.revisionId);
    ok(await settleExecutionStage(db,a.claim,{kind:'observed',receiptDigest:'e'.repeat(64)}));
    for(const stage of ['rollout','verify'] as const){const next=ok(await takeExecutionStage(db,ref,stage,worker,runId));if(next.action!=='execute')throw Error('New rollout/verification required');ok(await settleExecutionStage(db,next.claim,{kind:'observed',receiptDigest:'e'.repeat(64)}));}
    expect((await db.query('select deployed_revision_id from public.environments where id=$1',[ref.environmentId]))[0].deployed_revision_id).toBe(ref.revisionId);
   }finally{h.commit=pin;h.source='2'.repeat(64);h.config='1'.repeat(64);h.allowSyntheticPromotion=false;h.rollbackProof=null;h.verified.clear();}
 });
 it.runIf(!!nativeBin)('two physical DB clients cannot both reserve last workspace exposure; unacknowledged observed result does not free it',async()=>{
  const a=await setup('race-a',true,'last-slot'),b=await setup('race-b',true,'last-slot');const ca=await native!.connect(),cb=await native!.connect();
  const preview=await Promise.all([reviewExecutionRequest(ca,a.s,a.q),reviewExecutionRequest(cb,b.s,b.q)]);
  const calls=[a,b].map((x,i)=>requestExecution(i?cb:ca,x.s,{...x.q,requestId:randomUUID(),expectedMode:'customer-owned',executionReviewToken:ok(preview[i]).executionReviewToken}));
  const res=await Promise.all(calls);expect(res.filter(z=>z.ok)).toHaveLength(1);expect(res.filter(z=>!z.ok)).toEqual([{ok:false,code:'quota_exhausted'}]);
  expect(await db.query("select operation_id from zenith_execution.requests where workspace_id='last-slot'")).toHaveLength(1);
 });
 it('keeps real explicit native proposals and decisions out of the generic platform broker',async()=>{
  const x=await setup('legacy-broker'),{result}=await req(x),key={workspaceId:x.s.workspaceId,operationId:result.operationId};
  const {makeHarness}=await import('../capabilities/support');
  const {PlatformBrokerStore}=await import('@/lib/capabilities/platform-store');
  const {createBroker}=await import('@/lib/capabilities/platform');
  const legacy=await makeHarness({kind:'memory'});
  // The operation and status are real native rows. Only the test workspace membership resolver is supplied.
  const broker=createBroker({...legacy.deps,store:new PlatformBrokerStore(db),roles:{resolve:async()=>({role:'admin'})}});
  const human={kind:'user' as const,id:x.s.actorId,name:'Fixture'};
  const [op]=await db.query<{proposal_digest:string;status:string}>('select proposal_digest,status from platform.operations where id=$1',[key.operationId]);
  const decision={...key,proposalDigest:op.proposal_digest,approver:human,session:{method:'browser_session' as const,subject:human.id,verifiedAtMs:Date.now()}};
  for(const invoke of [()=>broker.approve(decision),()=>broker.reject(decision),()=>broker.getOperationDetail({...key,principal:human}),()=>broker.listOperationEvents({...key,principal:human}),
   ()=>broker.cancelOperation({...key,principal:human}),()=>broker.beginExecution({...key,holder:'legacy',audience:'worker'}),()=>broker.completeExecution({...key,outcome:'succeeded'})])
    await expect(invoke()).rejects.toMatchObject({code:'not_found'});
  expect((await broker.listOperations({workspaceId:key.workspaceId,principal:human})).items.map(v=>v.id)).not.toContain(key.operationId);
  const {signalDurably}=await import('@/lib/controlplane/outbox/signal');
  expect(await signalDurably({...key,signal:'approvalRecorded',key:'legacy-test'},{sql:db})).toEqual({delivered:false,reason:'not_found'});
  expect(await db.query("select id from platform.durable_intents where workspace_id=$1 and operation_id=$2",[key.workspaceId,key.operationId])).toEqual([]);
  await expect(broker.propose({capability:'deployment.deploy',scope:x.sc,input:{executionProtocol:'explicit-v1'}},human)).rejects.toMatchObject({code:'invalid_request'});
  expect(await db.query('select status from platform.operations where id=$1',[key.operationId])).toEqual([{status:op.status}]);
  expect(await db.query('select 1 from platform.approvals where operation_id=$1',[key.operationId])).toEqual([]);
  expect(await db.query('select 1 from platform.workflow_start_intents where operation_id=$1',[key.operationId])).toEqual([]);
  expect(await readExecutionRequest(db,x.s,{...x.q,requestId:result.requestId})).toMatchObject({ok:true,state:'queued'});
 });
 it('binds reviewed identity to a native restore epoch; stale browser/worker and a plain or wrong workflow id cannot claim again',async()=>{
  const old=await setup('restore-old'),fresh=await setup('restore-new');
  const preview=ok(await reviewExecutionRequest(db,fresh.s,fresh.q)),cmd={...fresh.q,expectedMode:preview.mode,executionReviewToken:preview.executionReviewToken,requestId:randomUUID()};
  const prior=await req(old),oldRef=reference(old,prior.result);ok(await prepareExecutionStart(db,oldRef,worker));
  const oldRun=await recordStart(oldRef);
  const [before]=await db.query<{epoch:number}>('select platform.current_recovery_epoch()::integer epoch');expect(before.epoch).toBe(0);
  await db.query("insert into platform.recovery_epochs(epoch,kind,actor,reason,restore_run_id) values (1,'restore','isolated-fixture','epoch regression','restore-native-fixture')");
  expect(await requestExecution(db,fresh.s,cmd)).toMatchObject({ok:false,code:'review_changed'});
  expect(await db.query('select id from platform.operations where workspace_id=$1',[fresh.s.workspaceId])).toEqual([]);
  expect(await db.query('select active_deployment_id from public.environments where id=$1',[fresh.q.environmentId])).toEqual([{active_deployment_id:null}]);
  expect((await takeExecutionStage(db,oldRef,'build',worker,oldRun,'op-'+oldRef.operationId)).ok).toBe(false);
  expect(await db.query('select 1 from zenith_execution.stage_attempts where operation_id=$1',[oldRef.operationId])).toEqual([]);
  const v=await req(fresh),ref=reference(fresh,v.result);expect(v.cmd.executionReviewToken).not.toBe(cmd.executionReviewToken);
  expect(await db.query('select workflow_id,recovery_epoch::integer epoch from platform.operations where id=$1',[ref.operationId])).toEqual([{epoch:1,workflow_id:'op-'+ref.operationId+'-e1'}]);
  const prepared=ok(await prepareExecutionStart(db,ref,worker));expect(prepared.operationFence).toBeGreaterThan(1000000000);
  const runId=await recordStart(ref);
  for(const [wid,rid] of [['op-'+ref.operationId,runId],['op-'+ref.operationId+'-e2',runId],['op-'+oldRef.operationId+'-e1',runId],['op-'+ref.operationId+'-e1',oldRun]]){
   expect((await takeExecutionStage(db,ref,'build',worker,rid,wid)).ok).toBe(false);
  }
  expect(await db.query('select 1 from zenith_execution.stage_attempts where operation_id=$1',[ref.operationId])).toEqual([]);
  expect(await takeExecutionStage(db,ref,'build',worker,runId,'op-'+ref.operationId+'-e1')).toMatchObject({ok:true,action:'execute'});
 });
});
