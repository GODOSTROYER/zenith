/** Real disposable PostgreSQL dialect, scoped grant+source receipt, immutable vault metadata and actual 0042 SQL. No provider, real credentials or transport. */
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {readFile} from 'node:fs/promises';
import {openPlatformDb,type PlatformDbHandle} from '@/lib/controlplane/db';
import {changeProjectRepository} from '@/lib/sources/github/project-source';
import {readReviewedGithubSource,retainStagedGithubSource} from '@/lib/sources/github/release-source-witness';
import type {ExecutionRequirements} from '@/lib/sources/github/execution-requirements';
import {withIsolatedExecutionDestination} from '@/lib/beta/isolated-execution-destination';
import {inspectExecutionConfiguration,type ExecutionConfigScope} from '@/lib/beta/execution-config';
import {inspectPlanningBindingRecords,resolveConfigurationParts} from '@/lib/beta/execution-config/private';
const ws='studio',p='portfolio',e='staging',svc='portfolio-web',sha='a'.repeat(40),ctx='c'.repeat(64),mode='customer-owned' as const,region='ap-south-1',account='333333333333';
const source={type:'git' as const,repo:'https://github.com/acme/app',ref:sha,dockerfile:'Dockerfile',contextDir:'',contextDigest:ctx};
const base:Omit<ExecutionConfigScope,'sourceDigest'|'manifest'>={workspaceId:ws,projectId:p,serviceId:svc,environmentId:e,commitSha:sha,mode,region,accountId:account};
const envSpec=(env:object[]=[])=>({version:1,services:[{id:svc,name:'portfolio',kind:'web',source,port:8080,healthPath:'/healthz',env,replicas:1,size:'small',ownership:'managed'}],resources:[],routes:[],bindings:[]});
const req=(patch:Partial<ExecutionRequirements>={}):ExecutionRequirements=>({format:'zenith.github.runtime-requirements.v1',state:'complete',port:8080,healthPath:'/healthz',variables:[],dependencies:[],...patch});
let db:PlatformDbHandle;
async function stage(requirements?:ExecutionRequirements){
 await retainStagedGithubSource(db,{workspaceId:ws,projectId:p,serviceId:svc,repository:'acme/app',commitSha:sha,dockerfile:'Dockerfile',contextDir:'',contextDigest:ctx,
 bindingId:'bound',bindingVersion:1,sourceVersion:1,repositoryId:7,root:'',branch:'main',...(requirements?{requirements}:{})},async()=>{});
 const current=await db.tx(t=>readReviewedGithubSource(t,{workspaceId:ws,projectId:p,serviceId:svc,source}));if(!current.ok)throw Error('Missing proven private fixture source');return current.digest;
}
const currentConfig=(sourceDigest:string,manifest=envSpec(),override:Partial<typeof base>={})=>db.tx(t=>inspectExecutionConfiguration(t,{...base,...override,sourceDigest,manifest}));
const register=async (sourceDigest:string,bindings:object)=>db.query(`insert into public.beta_execution_config_bindings
 (workspace_id,project_id,environment_id,service_id,mode,account_id,region,source_digest,generation,state,bindings,observed_at,valid_until)
 values($1,$2,$3,$4,$5,$6,$7,$8,1,'active',$9::text::jsonb,now()-interval '3 seconds',now()+interval '1 hour')
 on conflict(workspace_id,project_id,environment_id,service_id,source_digest) do update set generation=beta_execution_config_bindings.generation+1,state='active',source_digest=excluded.source_digest,bindings=excluded.bindings,observed_at=excluded.observed_at,valid_until=excluded.valid_until`,
 [ws,p,e,svc,mode,account,region,sourceDigest,JSON.stringify(bindings)]);
const vault=(k:string)=>'vault:'+p+'/'+svc+'/'+k;
const arn=(k:string)=>'arn:aws:secretsmanager:'+region+':'+account+':secret:zenith/'+[ws,p,e,svc,k].join('/')+'-ABC123';
async function actualSecret(k:string){
 const ref=vault(k);await db.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext) values($1,$2,'fixture','fixture','never-read-fixture') on conflict do nothing",[ws,ref]);
 const [m]=await db.query<{version:number;updatedAt:string;rowFence:string}>(`select version,xmin::text "rowFence",to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') "updatedAt" from public.secrets where workspace_id=$1 and ref=$2`,[ws,ref]);
 return {key:k,ref,version:m.version,updatedAt:m.updatedAt,rowFence:m.rowFence,targetArn:arn(k),targetVersion:'a'.repeat(32),deliveryReceipt:'c'.repeat(64)};
}
const seq=120000;
beforeAll(async()=>{
 db=await openPlatformDb({kind:'pglite'});
 await db.exec('create role anon nologin;create role authenticated nologin;create role service_role nologin;');
 await db.exec(await readFile('supabase/migrations/0001_system_of_record.sql','utf8'));
 await db.exec(await readFile('supabase/migrations/0042_beta_execution_configuration.sql','utf8'));
 await db.query("insert into platform.github_source_bindings(workspace_id,binding_id,app_id,installation_id,repository_id,owner,repo,version,bound_by) values($1,'bound','1',2,7,'acme','app',1,'human')",[ws]);
 await changeProjectRepository(db,ws,'human',{projectId:p,bindingId:'bound',expectedVersion:0,ref:'main',root:'',contextDir:''},async()=>{});
},120000);afterAll(async()=>{await db?.close();});
describe('actual environment-bound execution config; safe summary vs private worker projection',()=>{
 it('requires a v1 bounded observation for execution; legacy receipt still exists but cannot become ready',async()=>{
  const d=await stage();expect(await currentConfig(d)).toMatchObject({ok:false,code:'source_requirements_unavailable'});
  const partial=await stage(req({state:'incomplete'}));expect(await currentConfig(partial)).toMatchObject({ok:false,code:'unsupported_requirements'});
 },seq);
 it('admits a true no-egress single web service; changed manifest/config or another workspace never supplies that receipt',async()=>{
  const d=await stage(req());expect(await currentConfig(d)).toMatchObject({ok:true,port:8080,healthPath:'/healthz',plainCount:0,secretCount:0,externalCount:0});
  expect((await currentConfig(d,envSpec(),{workspaceId:'other'})).ok).toBe(false);expect((await currentConfig('f'.repeat(64))).ok).toBe(false);
  const m=envSpec();m.services[0].port=5050;expect((await currentConfig(d,m)).ok).toBe(false);
  const data={...envSpec(),resources:[{id:'db',kind:'postgres'}]};expect(await db.tx(t=>inspectExecutionConfiguration(t,{...base,sourceDigest:d,manifest:data}))).toMatchObject({ok:false,code:'unsupported_requirements'});
  expect((await currentConfig(d,envSpec([{key:'MY_TOKEN',value:'fixed-demo-value'}]))).ok).toBe(false);
 },seq);
 it('requires each detected key even with no secret material permitted; no value, local origin or access proof is invented',async()=>{
  const d=await stage(req({variables:[{name:'APP_MODE',classification:'config'}]}));expect(await currentConfig(d)).toMatchObject({ok:false,code:'configuration_unavailable'});
  const r=await currentConfig(d,envSpec([{key:'APP_MODE',value:'demo-mode'}]));expect(r).toMatchObject({ok:true,plainCount:1});expect(JSON.stringify(r)).not.toContain('demo-mode');
 },seq);
 it('does not mistake a project-shared source and target-shaped v1 receipt for environment-scoped delivery, including Postgres and Supabase Auth',async()=>{
  const names=['DATABASE_URL','SUPABASE_ANON_KEY'];const vars=names.map(key=>({key,secretRef:vault(key)})),url={key:'SUPABASE_URL',value:'https://login.fixture.dev'};
  const d=await stage(req({variables:[...names.map(name=>({name,classification:'secret' as const})),{name:'SUPABASE_URL',classification:'config'}],dependencies:['postgres','supabase-auth']}));
  const m=envSpec([...vars,url]);expect((await currentConfig(d,m)).ok).toBe(false);
  const secrets=await Promise.all(names.map(actualSecret)),egress=[{kind:'postgres',host:'postgres.fixture.dev',port:5432,key:'DATABASE_URL',policyReceipt:'d'.repeat(64)},
   {kind:'supabase-auth',host:'login.fixture.dev',port:443,key:'SUPABASE_URL',policyReceipt:'e'.repeat(64)}];const valid={schema:'zenith.runtime-config.v1',secrets,egress};
  await register(d,valid);const good=await currentConfig(d,m);
  // A privileged control-plane key is never required by the narrow Auth-only workload.
  expect((await currentConfig(d,envSpec([...vars,url,{key:'SUPABASE_SERVICE_ROLE_KEY',secretRef:vault('SUPABASE_SERVICE_ROLE_KEY')}]))).ok).toBe(false);expect(good).toEqual({ok:false,code:'secret_binding_unavailable'});
  for(const x of ['fixture.dev','arn:aws','never-read','vault:','anon-key-value'])expect(JSON.stringify(good)).not.toContain(x);
  // v1 planning still checks the native row fence. Recreating the same ref at
  // the same version AND timestamp may not resurrect the previous inventory record.
  expect((await db.tx(t=>inspectPlanningBindingRecords(t,{...base,sourceDigest:d,manifest:m}))).ok).toBe(true);
  const undo=Error('fixture rollback');
  await expect(db.tx(async t=>{
   const [before]=await t.query<{updated_at:Date|string}>('select updated_at from public.secrets where workspace_id=$1 and ref=$2',[ws,vault(names[0])]);
   await t.query('delete from public.secrets where workspace_id=$1 and ref=$2',[ws,vault(names[0])]);
   await t.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext,updated_at,version) values($1,$2,'opaque','opaque','different-fixture',$3,1)",[ws,vault(names[0]),before.updated_at]);
   expect(await inspectPlanningBindingRecords(t,{...base,sourceDigest:d,manifest:m})).toEqual({ok:false,code:'secret_binding_unavailable'});
   throw undo;
  })).rejects.toBe(undo);
  const internal=await db.tx(t=>resolveConfigurationParts(t,{...base,sourceDigest:d,manifest:m}));expect(internal).toEqual({ok:false,code:'secret_binding_unavailable'});
  for(const [key,patch] of [['targetArn',arn('DATABASE_URL').replace(account,'777777777777')],['ref',vault('OTHER')],['targetVersion','AWSCURRENT'],['rowFence','3']] as const){await register(d,{...valid,secrets:[{...secrets[0],[key]:patch},secrets[1]]});expect((await currentConfig(d,m)).ok).toBe(false);}
  for(const alter of [[{...egress[0],host:'127.0.0.1'},egress[1]],[egress[0],{...egress[1],host:'other.fixture.dev'}],[egress[1]]]){await register(d,{...valid,egress:alter});expect((await currentConfig(d,m)).ok).toBe(false);}
  await register(d,valid);expect((await currentConfig(d,m,{mode:'zenith-managed'})).ok).toBe(false);await db.query('update public.secrets set version=version+1 where workspace_id=$1 and ref=$2',[ws,vault(names[0])]);expect(await currentConfig(d,m)).toMatchObject({ok:false,code:'secret_binding_unavailable'});
  await db.query("update public.beta_execution_config_bindings set generation=generation+1,state='revoked'");expect((await currentConfig(d,m)).ok).toBe(false);
 },seq);
 it('cannot repurpose a shared install even with flags; native one-workspace attestation and transaction are mandatory',async()=>{
  const fn=vi.fn(async()=>({ok:true}));vi.stubEnv('ZENITH_BETA_FRESH_TARGET_SELECTION','');expect(await withIsolatedExecutionDestination(db,ws,true,fn)).toMatchObject({ok:false});
  vi.stubEnv('ZENITH_BETA_FRESH_TARGET_SELECTION','isolated-bootstrap');try{
   expect(await withIsolatedExecutionDestination(db,ws,true,fn)).toMatchObject({ok:false});expect(fn).not.toHaveBeenCalled();
   await db.query("insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,'Owned inert beta')",[ws]);
   await db.query("insert into public.beta_execution_isolated_bootstrap(singleton,workspace_id,enabled,generation,observed_at,valid_until) values(true,$1,true,1,now(),now()+interval '1 hour')",[ws]);
   expect(await withIsolatedExecutionDestination(db,ws,true,fn)).toEqual({ok:true});expect(fn).toHaveBeenCalledTimes(1);
   await db.query("insert into public.workspaces(id,workspace_id,slug,name) values('other','other','other','Separate workspace')");
   expect(await withIsolatedExecutionDestination(db,ws,true,fn)).toMatchObject({ok:false});expect(await withIsolatedExecutionDestination(db,'other',false,fn)).toMatchObject({ok:false});expect(fn).toHaveBeenCalledTimes(1);
  }finally{vi.unstubAllEnvs();}
 },seq);
 it('locks ACL on populated replay and forbids application accounts from minting endorsements',async()=>{
  await db.exec(await readFile('supabase/migrations/0042_beta_execution_configuration.sql','utf8'));
  const roles=await db.query<{name:string;can_write:boolean;can_read:boolean;can_call:boolean}>(`select v name,has_table_privilege(v,'public.beta_execution_config_bindings','INSERT') can_write,has_table_privilege(v,'public.beta_execution_config_bindings','SELECT') can_read,has_function_privilege(v,'public.zenith_read_execution_config(text,text,text,text,text,text,text,text)','EXECUTE') can_call from unnest(array['anon','authenticated','service_role']) v`);expect(roles).toEqual([{name:'anon',can_write:false,can_read:false,can_call:false},{name:'authenticated',can_write:false,can_read:false,can_call:false},{name:'service_role',can_write:false,can_read:false,can_call:true}]);
 },seq);
});
