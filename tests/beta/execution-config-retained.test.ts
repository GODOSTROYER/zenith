/** Actual PostgreSQL schema, scope/grant, versioned vault, stage/serving CAS and
 * original-source capsule; observer and deployment activity are inert fixtures.
 * This is a historical configuration test, not a real AWS recovery/traffic test. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {migratePlatformDb,openPlatformDb,type PlatformDbHandle} from '@/lib/controlplane/db';
import {temporaryNativePostgres} from '../../scripts/ops/fixtures/beta-release-intake/temporary-postgres';
import type {Sql} from '@/lib/controlplane/types';
import {digest} from '@/lib/controlplane/digest';
import * as operations from '@/lib/controlplane/db/repos/operations';
import * as leases from '@/lib/controlplane/db/repos/leases';
import {changeProjectRepository} from '@/lib/sources/github/project-source';
import {readReviewedGithubSource,retainStagedGithubSource} from '@/lib/sources/github/release-source-witness';
import type {ExecutionRequirements} from '@/lib/sources/github/execution-requirements';
import {resolveConfigurationParts} from '@/lib/beta/execution-config/private';
import {resolveRetainedConfigurationParts} from '@/lib/beta/execution-config/retained';
import {storeServingCapsule} from '@/lib/beta/trusted-release/capsule';
import {bindingDigest,observeServing,startServingObservation} from '@/lib/beta/trusted-release/observer';
import {readServingEnrollment} from '@/lib/beta/trusted-release/enrollment';
import {binding,ports} from './trusted-release/fixtures';
import {seedTestIngress} from './trusted-release/enrollment.fixture';
const W='retained-w',P='retained-p',E='retained-e',S='portfolio-web',O='retained-A',D='deploy-A',R='rev-A',recipe='Dockerfile',contextDigest='e'.repeat(64),repo='acme/project';
const scope={workspaceId:W,projectId:P,environmentId:E},previous={operationId:O,revisionId:R},requirements:ExecutionRequirements={format:'zenith.github.runtime-requirements.v1',state:'complete',port:8080,healthPath:'/healthz',variables:[{name:'API_TOKEN',classification:'secret'},{name:'MODE',classification:'config'}],dependencies:[]};
const b=binding(),{accountId,region,mode}=b.target;const ref='vault:'+P+'/'+S+'/API_TOKEN',targetArn='arn:aws:secretsmanager:'+region+':'+accountId+':secret:zenith/'+[W,P,E,S,'API_TOKEN'].join('/')+'-ABCDEF';
let db:PlatformDbHandle,pg:Awaited<ReturnType<typeof temporaryNativePostgres>>|undefined;
beforeAll(async()=>{const binary=process.env.ZENITH_HELD_INTAKE_FIXTURE_PG_BIN;if(binary){pg=await temporaryNativePostgres(binary);db=pg.db;}else db=await openPlatformDb({kind:'pglite',migrate:false});
 await db.exec('create role anon;create role authenticated;create role service_role;');await migratePlatformDb(db);
 for(const f of ['0001_system_of_record.sql','0041_explicit_execution.sql','0042_beta_execution_configuration.sql','0043_verified_release_observations.sql'])await db.exec(readFileSync('supabase/migrations/'+f,'utf8'));
},120000);afterAll(async()=>{if(pg)await pg.cleanup();else await db?.close();});
async function stage(sha:string,value:string){
 const source={type:'git',repo:'https://github.com/'+repo,ref:sha,dockerfile:recipe,contextDir:'',contextDigest},manifest={version:1,services:[{id:S,name:'web',kind:'web',source,port:8080,healthPath:'/healthz',env:[{key:'API_TOKEN',secretRef:ref},{key:'MODE',value}],replicas:1,size:'small',ownership:'managed'}],resources:[],routes:[],bindings:[]};
 await retainStagedGithubSource(db,{workspaceId:W,projectId:P,serviceId:S,bindingId:'installed',bindingVersion:1,sourceVersion:1,repositoryId:7,root:'',branch:'main',repository:repo,commitSha:sha,dockerfile:recipe,contextDir:'',contextDigest,requirements},async()=>{});
 const w=await readReviewedGithubSource(db,{workspaceId:W,projectId:P,serviceId:S,source});if(!w.ok)throw Error('Synthetic GitHub grant not current');
 const [v]=await db.query<{version:number;rowFence:string;updatedAt:string}>(`select version,xmin::text "rowFence",to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') "updatedAt" from public.secrets where workspace_id=$1 and ref=$2`,[W,ref]);
 const registered={schema:'zenith.runtime-config.v1',egress:[],secrets:[{key:'API_TOKEN',ref,...v,targetArn,targetVersion:'A'.repeat(32),deliveryReceipt:'c'.repeat(64)}]};
 await db.query(`insert into public.beta_execution_config_bindings(workspace_id,project_id,environment_id,service_id,mode,account_id,region,source_digest,generation,state,bindings,observed_at,valid_until)
 values($1,$2,$3,$4,$5,$6,$7,$8,1,'active',$9::text::jsonb,now(),now()+interval '1 hour')`,[W,P,E,S,mode,accountId,region,w.digest,JSON.stringify(registered)]);
 return {...scope,mode,accountId,region,serviceId:S,commitSha:sha,sourceDigest:w.digest,manifest};
}
async function change(f:(tx:Sql)=>Promise<void>){await expect(db.tx(async tx=>{await f(tx);throw Error('ROLLBACK_TEST_BRANCH');})).rejects.toThrow('ROLLBACK_TEST_BRANCH');}
describe('retained exact configuration after independently staging another commit',()=>{
 it('recovers original A after B; denies source, target, value or secret generation drift without substituting B',async()=>{
  await db.query("insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,$1)",[W]);
  await db.query("insert into public.members(id,workspace_id,role) values('alice',$1,'admin')",[W]);
  await db.query("insert into public.projects(id,workspace_id,slug,name) values($1,$2,$1,$1)",[P,W]);
  await db.query("insert into public.environments(id,workspace_id,project_id,class,active_deployment_id) values($1,$2,$3,'staging',$4)",[E,W,P,D]);
  await db.query("insert into public.revisions(id,workspace_id,project_id,number) values($1,$2,$3,1)",[R,W,P]);
  await db.query("insert into public.deployments(id,workspace_id,project_id,environment_id,revision_id,status,data) values($1,$2,$3,$4,$5,'planning',jsonb_build_object('executionProtocol','explicit-v1','executor','workflow','operationId',$6::text))",[D,W,P,E,R,O]);
  await db.query("insert into platform.github_source_bindings(workspace_id,binding_id,app_id,installation_id,repository_id,owner,repo,version,bound_by) values($1,'installed','1',2,7,'acme','project',1,'alice')",[W]);
  await changeProjectRepository(db,W,'alice',{projectId:P,bindingId:'installed',expectedVersion:0,ref:'main',root:'',contextDir:''},async()=>{});
  await db.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext) values($1,$2,'stub','stub','never-read-test-value')",[W,ref]);
  const a=await stage('a'.repeat(40),'BLUE'),cfg=await db.tx(t=>resolveConfigurationParts(t,a));if(!cfg.ok)throw Error('Real source/config refused '+cfg.code);
  await db.query("insert into public.revision_manifests(workspace_id,revision_id,manifest) values($1,$2,$3::text::jsonb)",[W,R,JSON.stringify(a.manifest)]);
  const until=new Date(Date.now()+20*60000).toISOString(),c=b.claim;Object.assign(c,{...scope,deploymentId:D,revisionId:R,operationId:O,claimId:randomUUID(),previousRevisionId:null,sourceDigest:a.sourceDigest,requirementsDigest:cfg.summary.requirementsDigest,configDigest:cfg.summary.configDigest,secretSetDigest:cfg.summary.secretSetDigest,validUntil:until});
  const es={...scope,mode,region,accountId,providerPolicyDigest:c.providerPolicyDigest,targetDigest:c.targetDigest};await seedTestIngress(db,es);b.ingress.validUntil=(await readServingEnrollment(db,es))!.validUntil;
  const input={executionProtocol:'explicit-v1',deploymentId:D,revisionId:R,reviewDigest:c.reviewDigest,mode};
  const {operation:op}=await operations.create(db,{id:O,workspaceId:W,principal:{kind:'user',id:'alice',name:'Inert test'},proposal:{capability:'deployment.deploy',scope,input,summary:'Test',details:[],risk:'high'},status:'approved',approvalRequired:false,ttlMs:3600000,workflowId:'op-'+O});
  await operations.transition(db,{workspaceId:W,id:O,from:['approved'],to:'queued'});const l=await leases.acquire(db,{scope:'env:'+E,workspaceId:W,holder:'explicit:'+O,ttlMs:900000});if(!l)throw Error('Fixture lease missing');
  await operations.claimForExecution(db,{workspaceId:W,id:O,expectedDigest:op.proposalDigest,holder:'worker',leaseMs:900000,lease:l});c.operationFence=l.fenceToken;
  await db.query(`insert into zenith_execution.requests(operation_id,workspace_id,project_id,environment_id,deployment_id,revision_id,requested_by,request_id,mode,region,service_id,commit_sha,review_digest,source_digest,manifest_digest,target_digest,requirements_digest,config_digest,secret_set_digest,policy_digest,provider_policy_digest,project_version,environment_version,review_until,valid_until,upper_cost_milli_usd)
 values($1,$2,$3,$4,$5,$6,'alice',$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,1,1,$21,$21,10)`,[O,W,P,E,D,R,randomUUID(),mode,region,S,a.commitSha,c.reviewDigest,a.sourceDigest,digest(a.manifest),c.targetDigest,c.requirementsDigest,c.configDigest,c.secretSetDigest,c.policyDigest,c.providerPolicyDigest,until]);
  await db.query("update zenith_execution.requests set state='starting' where operation_id=$1",[O]);await db.query("update zenith_execution.requests set state='running' where operation_id=$1",[O]);
  for(const [n,step] of ['build','publish','provision','rollout','verify'].entries()){
   await db.query("insert into zenith_execution.stage_attempts(operation_id,stage,generation,claim_id,state,lease_until) values($1,$2,$3,$4,'claimed',$5)",[O,step,n+1,step==='verify'?c.claimId:randomUUID(),until]);
   if(step!=='verify')await db.query("update zenith_execution.stage_attempts set state='observed',receipt_digest=$3 where operation_id=$1 and stage=$2",[O,step,'c'.repeat(64)]);
  }
  await db.query("update zenith_execution.requests set artifact_digest=$2 where operation_id=$1",[O,b.target.imageDigest]);
  const reader=ports(b);reader.probe=async(_,root)=>({root,at:new Date().toISOString(),expiresAt:until,ip:'8.8.8.8',status:200});
  const pending=await startServingObservation(b,reader),proof=pending&&await observeServing(b,reader,pending);if(!pending||!proof)throw Error('Synthetic observer refused');
  await db.query("insert into zenith_execution.ingress_probes(operation_id,claim_id,generation,binding_digest,trace_root,pending) values($1,$2,$3,$4,$5,$6::text::jsonb)",[O,c.claimId,c.generation,bindingDigest(b),pending.probe.root,JSON.stringify(pending)]);
  const args=[W,P,E,D,R,O,c.claimId,c.generation,c.operationFence,bindingDigest(b),proof.receiptDigest];
  await db.query(`insert into zenith_execution.serving_evidence(workspace_id,project_id,environment_id,deployment_id,revision_id,operation_id,claim_id,generation,operation_fence,binding_digest,receipt_digest,review_digest,artifact_digest,proof,native_target)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::text::jsonb,$15::text::jsonb)`,[...args,c.reviewDigest,c.artifactDigest,JSON.stringify(proof),JSON.stringify(b.target)]);
  expect(await db.tx(t=>storeServingCapsule(t,b,proof.receiptDigest))).toBe(true);
  expect(await db.tx(t=>resolveRetainedConfigurationParts(t,a,previous))).toMatchObject({ok:false}); // Not published yet.
  await db.tx(async tx=>{
   expect(await tx.query("select zenith_execution.publish_verified($1,$2,$3,$4,$5,$6,$7::uuid,$8::int,$9::bigint,$10,$11) as ok",args)).toEqual([{ok:true}]);
   // Publication and request settlement are distinct SQL records. Until BOTH are observed/committed this is not a previous verified operation.
   expect((await resolveRetainedConfigurationParts(tx,a,previous)).ok).toBe(false);
   expect(await tx.query("update zenith_execution.stage_attempts set state='observed',receipt_digest=$3 where operation_id=$1 and stage='verify' and claim_id=$2 and state='claimed' returning state",[O,c.claimId,proof.receiptDigest])).toEqual([{state:'observed'}]);
   expect(await tx.query("update zenith_execution.requests set state='verified' where operation_id=$1 and state='running' returning state",[O])).toEqual([{state:'verified'}]);
   expect(await operations.transition(tx,{workspaceId:W,id:O,from:['running'],to:'succeeded',fence:{scope:'env:'+E,fenceToken:c.operationFence}})).toBeTruthy();
   expect(await leases.release(tx,{scope:'env:'+E,holder:'explicit:'+O,fenceToken:c.operationFence})).toBeTruthy();
  });
  const newer=await stage('b'.repeat(40),'GREEN');expect((await db.tx(t=>resolveConfigurationParts(t,a))).ok).toBe(false);expect((await db.tx(t=>resolveConfigurationParts(t,newer))).ok).toBe(true);
  const old=await db.tx(t=>resolveRetainedConfigurationParts(t,a,previous));expect(old,old.ok?'matched':old.code).toMatchObject({ok:true,runtime:{variables:[{key:'MODE',value:'BLUE'}],secrets:[{targetVersion:'A'.repeat(32)}]}});expect(JSON.stringify(old)).not.toContain('never-read-test-value');
  for(const q of [{...a,accountId:'999999999999'},{...a,environmentId:'other'},{...a,manifest:newer.manifest},{...a,sourceDigest:newer.sourceDigest},{...a,commitSha:newer.commitSha}])expect((await db.tx(t=>resolveRetainedConfigurationParts(t,q,previous))).ok).toBe(false);
  expect((await db.tx(t=>resolveRetainedConfigurationParts(t,a,{operationId:'foreign',revisionId:R}))).ok).toBe(false);
  await change(async t=>{await t.query("update platform.github_source_bindings set version=version+1,revoked_at=now() where workspace_id=$1",[W]);expect((await resolveRetainedConfigurationParts(t,a,previous)).ok).toBe(false);});
  await change(async t=>{await t.query("update public.beta_execution_config_bindings set generation=generation+1,state='revoked' where workspace_id=$1 and source_digest=$2",[W,a.sourceDigest]);expect((await resolveRetainedConfigurationParts(t,a,previous)).ok).toBe(false);expect((await resolveConfigurationParts(t,newer)).ok).toBe(true);});
  await change(async t=>{const [before]=await t.query<{updated_at:Date|string}>('select updated_at from public.secrets where workspace_id=$1 and ref=$2',[W,ref]);await t.query('delete from public.secrets where workspace_id=$1 and ref=$2',[W,ref]);await t.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext,updated_at,version) values($1,$2,'x','x','other-test-value',$3,1)",[W,ref,before.updated_at]);expect((await resolveRetainedConfigurationParts(t,a,previous)).ok).toBe(false);});
 },120000);
});
