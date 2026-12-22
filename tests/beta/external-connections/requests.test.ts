import {randomUUID} from 'node:crypto';
import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
import {openPlatformDb,type PlatformDbHandle} from '@/lib/controlplane/db';
import {listExternalConnectionRequestKeys,proposeExternalConnectionRequest,submitExternalConnectionRequest,
 readExternalConnectionRequest,withdrawExternalConnectionRequest} from '@/lib/beta/external-connections/requests';
import {previewExternalConnectionOperatorReview,recordExternalConnectionOperatorReview} from '@/lib/beta/external-connections/requests/operator';
import {base,other,ops,who,files,form,installRequestFixture,nativeRef} from './request.fixture';

const auth=vi.hoisted(()=>({id:'',aal:'aal2',factor:true}));
vi.mock('@supabase/ssr',()=>({createServerClient:()=>({auth:{getClaims:async()=>({data:{claims:{sub:auth.id,aal:auth.aal,exp:Date.now()/1000+600}}}),getUser:async()=>({data:{user:{id:auth.id,email_confirmed_at:new Date().toISOString(),factors:auth.factor?[{factor_type:'totp',status:'verified'}]:[]}}})}})}));
vi.mock('@/lib/supabase/env',()=>({SUPABASE_URL:'http://auth.invalid',SUPABASE_PUBLIC_KEY:'',isSupabaseConfigured:()=>true}));
vi.mock('@/lib/supabase/route',()=>({sessionUserFromRequest:async()=>auth.id?{id:auth.id}:null}));
let db:PlatformDbHandle;
const t=120000, origin='https://zenith.example.org';
const request=(patch:Record<string,string>={})=>new NextRequest(origin+'/private-operator-fixture',{method:'POST',headers:{origin,...patch}});
beforeAll(async()=>{db=await openPlatformDb({kind:'pglite',migrate:false});await installRequestFixture(db);},t);
afterAll(async()=>{await db?.close();vi.unstubAllEnvs();});
const api=(id:string)=>({...base,requestId:id,expectedVersion:1});
const counts=async()=>({aws:(await db.query('select 1 from zenith_execution.requests')).length,
  configuration:(await db.query('select 1 from public.beta_execution_config_bindings')).length,
  nativeOps:(await db.query('select 1 from platform.operations')).length});
describe('native bookkeeping-only connection review requests',()=>{
 it('lists exact declared key sets, refuses unsafe shapes, and permits triage with genuinely missing refs without promoting readiness',async()=>{
  expect(await listExternalConnectionRequestKeys(db,who,base)).toMatchObject({ok:true,eligibleKeySets:[['DATABASE_URL'],['POSTGRES_URL']]});
  const b={...base,profile:'supabase-auth' as const};
  expect(await listExternalConnectionRequestKeys(db,who,b)).toMatchObject({ok:true,eligibleKeySets:[['SUPABASE_PUBLISHABLE_KEY','SUPABASE_URL']]});
  for(const selectedKeys of [['SUPABASE_URL'],['NEXT_PUBLIC_SUPABASE_URL','PUBLIC_SUPABASE_ANON_KEY'],['DATABASE_URL']])
    expect(await proposeExternalConnectionRequest(db,who,{...b,selectedKeys})).toEqual({ok:false,code:'keys_not_allowed'});
  const p=await proposeExternalConnectionRequest(db,who,{...b,selectedKeys:['SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY']});
  expect(p).toMatchObject({ok:true,setup:'metadata-missing',effect:'none',keyStates:[{key:'SUPABASE_PUBLISHABLE_KEY',state:'missing'},{key:'SUPABASE_URL',state:'missing'}]});
  for(const actorId of ['reader','editor','absent'])expect(await listExternalConnectionRequestKeys(db,{...who,actorId},base)).toEqual({ok:false,code:'not_authorized'});
  expect(await listExternalConnectionRequestKeys(db,who,{...base,serviceId:'sibling'})).toEqual({ok:false,code:'not_authorized'});
  for(const arg of [{host:'external'},{port:5432},{intent:'provision-new'},{secretValue:'opaque'},{profile:'postgres-transaction-pooler'},{profile:'redis-valkey'}]){
   const q={...base,...arg};expect(await listExternalConnectionRequestKeys(db,who,q as typeof base)).toEqual({ok:false,code:'invalid_input'});
  }
  expect(await readExternalConnectionRequest(db,who,base)).toEqual({ok:true,request:null});
  expect(await counts()).toEqual({aws:0,configuration:0,nativeOps:0});
 },t);
 it('persists once, same original form idempotently reads history, conflicts on active alternate key sets and refuses cross-actor or foreign replay',async()=>{
  const a=await form(db);
  const r=await submitExternalConnectionRequest(db,who,a);expect(r).toMatchObject({ok:true,request:{state:'requested',version:1,effect:'none',canWithdraw:true}});
  expect(await submitExternalConnectionRequest(db,who,a)).toEqual(r);
  expect(await readExternalConnectionRequest(db,who,{...base,requestId:a.requestId})).toEqual(r);
  expect(await submitExternalConnectionRequest(db,{...who,actorId:other},a)).toEqual({ok:false,code:'request_conflict'});
  expect(await submitExternalConnectionRequest(db,who,{...a,proposalToken:'0'.repeat(64)})).toEqual({ok:false,code:'request_conflict'});
  const alternate=await form(db,base,who,['POSTGRES_URL']);expect(await submitExternalConnectionRequest(db,who,alternate)).toEqual({ok:false,code:'request_conflict'});
  expect(await readExternalConnectionRequest(db,{workspaceId:'unrelated',actorId:who.actorId},{...base,requestId:a.requestId})).toEqual({ok:false,code:'not_authorized'});
  expect(await withdrawExternalConnectionRequest(db,{...who,actorId:other},api(a.requestId))).toEqual({ok:false,code:'not_authorized'});
  const retired=await withdrawExternalConnectionRequest(db,who,api(a.requestId));expect(retired).toMatchObject({request:{state:'withdrawn',withdrawalReason:'by-requester',version:2,canWithdraw:false}});
  expect(await submitExternalConnectionRequest(db,who,a)).toEqual(retired);
  expect(await withdrawExternalConnectionRequest(db,who,api(a.requestId))).toEqual({ok:false,code:'state_changed'});
  expect(await db.query("select state from zenith_external_review.history where workspace_id=$1 and request_id=$2::uuid order by version",[who.workspaceId,a.requestId])).toEqual([{state:'requested'},{state:'withdrawn'}]);
 },t);
 it('pins native target, source, membership and scoped absence/rotation without reading a value; another approved environment is not fungible',async()=>{
   const a=await form(db);const managed=await form(db,{...base,environmentId:'managed'});
   expect(await submitExternalConnectionRequest(db,who,{...managed,proposalToken:a.proposalToken})).toEqual({ok:false,code:'stale_proposal'});
   await db.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext) values($1,$2,'fixture','fixture','UNOPENED')",[who.workspaceId,nativeRef('DATABASE_URL')]);
   expect(await submitExternalConnectionRequest(db,who,a)).toEqual({ok:false,code:'stale_proposal'});
   const fresh=await form(db);
   await db.query('update public.secrets set version=version+1 where workspace_id=$1 and ref=$2',[who.workspaceId,nativeRef('DATABASE_URL')]);
   expect(await submitExternalConnectionRequest(db,who,fresh)).toEqual({ok:false,code:'stale_proposal'});
   const next=await form(db);
   await db.query("update public.environments set data=jsonb_set(data,'{region}',to_jsonb('us-west-2'::text)) where id=$1",[base.environmentId]);
   expect(await submitExternalConnectionRequest(db,who,next)).toEqual({ok:false,code:'target_unconfirmed'});
   await db.query("update public.environments set data=jsonb_set(data,'{region}',to_jsonb('ap-south-1'::text)) where id=$1",[base.environmentId]);
   expect(await submitExternalConnectionRequest(db,who,next)).toEqual({ok:false,code:'stale_proposal'});
   const before=await form(db);
   await db.query("update public.projects set data=jsonb_set(data,'{workingManifest,services,0,source,ref}',to_jsonb(repeat('b',40))) where id=$1",[base.projectId]);
   expect(await submitExternalConnectionRequest(db,who,before)).toEqual({ok:false,code:'source_unconfirmed'});
   await db.query("update public.projects set data=jsonb_set(data,'{workingManifest,services,0,source,ref}',to_jsonb(repeat('a',40))) where id=$1",[base.projectId]);
   expect(await submitExternalConnectionRequest(db,who,before)).toEqual({ok:false,code:'stale_proposal'});
   const original=await form(db);const accepted=await submitExternalConnectionRequest(db,who,original);expect(accepted).toMatchObject({ok:true,request:{state:'requested'}});
   await db.query("update public.members set role='viewer' where workspace_id=$1 and id=$2",[who.workspaceId,who.actorId]);
   expect(await submitExternalConnectionRequest(db,who,original)).toEqual({ok:false,code:'not_authorized'});
   const replacement={...who,actorId:other};
   expect(await readExternalConnectionRequest(db,replacement,{...base,requestId:original.requestId})).toMatchObject({request:{canWithdraw:true}});
   expect(await withdrawExternalConnectionRequest(db,replacement,api(original.requestId))).toMatchObject({ok:true,request:{state:'withdrawn',withdrawalReason:'requester-no-longer-admin'}});
   const audit=await db.query("select changed_by from zenith_external_review.history where workspace_id=$1 and request_id=$2::uuid and version=2",[who.workspaceId,original.requestId]);expect(audit).toEqual([{changed_by:other}]);
   const newForm=await form(db,base,replacement),newRow=await submitExternalConnectionRequest(db,replacement,newForm);expect(newRow).toMatchObject({request:{requestId:newForm.requestId,state:'requested'}});
   expect(await withdrawExternalConnectionRequest(db,replacement,api(newForm.requestId))).toMatchObject({ok:true});
   await db.query("update public.members set role='admin' where workspace_id=$1 and id=$2",[who.workspaceId,who.actorId]);
   expect(await submitExternalConnectionRequest(db,who,original)).toMatchObject({request:{state:'withdrawn'}});
   expect(JSON.stringify(accepted)).not.toMatch(/UNOPENED|vault:|arn:|@|secretRef|targetDigest|proposalToken|evidenceDigest/);
 },t);
 it('never accepts a plaintext in a selected secret field, cross-service reference, duplicate key or unsafe public URL as missing metadata',async()=>{
   const patch=async(v:object[])=>db.query("update public.projects set data=jsonb_set(data,'{workingManifest,services,0,env}',$2::text::jsonb) where id=$1",[base.projectId,JSON.stringify(v)]);
   for(const v of [[{key:'DATABASE_URL',value:'DO-NOT-RETURN'}],[{key:'DATABASE_URL',secretRef:'vault:foreign/service/key'}],
       [{key:'DATABASE_URL',secretRef:nativeRef('DATABASE_URL')},{key:'DATABASE_URL',secretRef:nativeRef('DATABASE_URL')}]]){
    await patch(v);expect(await proposeExternalConnectionRequest(db,who,{...base,selectedKeys:['DATABASE_URL']})).toEqual({ok:false,code:'bindings_unconfirmed'});
   }
   await patch([{key:'SUPABASE_URL',value:'https://user:secret@example.org/path?x=1'}]);
   expect(await proposeExternalConnectionRequest(db,who,{...base,profile:'supabase-auth',selectedKeys:['SUPABASE_URL','SUPABASE_PUBLISHABLE_KEY']})).toEqual({ok:false,code:'bindings_unconfirmed'});
   await db.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext) values($1,$2,'fixture','fixture','NEVER-READ') on conflict do nothing",[who.workspaceId,nativeRef('DATABASE_URL')]);
   await patch([{key:'DATABASE_URL',secretRef:nativeRef('DATABASE_URL')},{key:'POSTGRES_URL',secretRef:nativeRef('POSTGRES_URL')}]);
   expect(await proposeExternalConnectionRequest(db,who,{...base,selectedKeys:['DATABASE_URL']})).toMatchObject({setup:'metadata-missing',keyStates:[{key:'DATABASE_URL',state:'metadata-present'}]});
   expect(await proposeExternalConnectionRequest(db,who,{...base,selectedKeys:['POSTGRES_URL']})).toMatchObject({setup:'metadata-missing',keyStates:[{key:'POSTGRES_URL',state:'draft-only'}]});
   await patch([]);
 },t);
 it('requires current real operator route guards, MFA and separate scoped mandate; previous mandate/review and self-review never work',async()=>{
  vi.stubEnv('ZENITH_PLATFORM_ORIGIN',origin);vi.stubEnv('ZENITH_OPS_ADMIN_IDS',[ops,who.actorId].join(','));
  const input=await form(db),record=await submitExternalConnectionRequest(db,who,input);expect(record).toMatchObject({ok:true});
  const q={...api(input.requestId),workspaceId:who.workspaceId};
  const mandate=async(actor:string,serviceId=base.serviceId)=>db.query(`insert into zenith_external_review.reviewer_mandates(workspace_id,project_id,environment_id,service_id,profile,reviewer_id,version,enabled,valid_from,valid_until)
   values($1,$2,$3,$4,$5,$6,1,true,now()-interval '1 minute',now()+interval '1 hour')`,[who.workspaceId,base.projectId,base.environmentId,serviceId,base.profile,actor]);
  auth.id=ops;expect(await previewExternalConnectionOperatorReview(db,request(),q)).toEqual({ok:false,code:'review_held'});await mandate(ops,'other-service');
  expect(await previewExternalConnectionOperatorReview(db,request(),q)).toEqual({ok:false,code:'review_held'});
  await mandate(ops);await mandate(who.actorId);
  auth.id=who.actorId;expect(await previewExternalConnectionOperatorReview(db,request(),q)).toEqual({ok:false,code:'review_held'});
  auth.id=ops;auth.aal='aal1';expect(await previewExternalConnectionOperatorReview(db,request(),q)).toEqual({ok:false,code:'review_held'});auth.aal='aal2';
  auth.factor=false;expect(await previewExternalConnectionOperatorReview(db,request(),q)).toEqual({ok:false,code:'review_held'});auth.factor=true;
  const wrongHeaders:Record<string,string>[]=[{origin:'https://other.example.org'},{'x-zenith-actor':'spoof'},{'sec-fetch-site':'cross-site'},{authorization:'Bearer fixture'}];for(const bad of wrongHeaders)expect(await previewExternalConnectionOperatorReview(db,request(bad),q)).toEqual({ok:false,code:'review_held'});
  const p=await previewExternalConnectionOperatorReview(db,request(),q);if(!p.ok)throw Error('Missing independently authorized review: '+p.code);
  await db.query("update zenith_external_review.reviewer_mandates set enabled=false,version=version+1 where reviewer_id=$1 and service_id=$2",[ops,base.serviceId]);
  expect(await recordExternalConnectionOperatorReview(db,request(),{...q,operatorReviewToken:p.operatorReviewToken})).toEqual({ok:false,code:'review_held'});
  await db.query("update zenith_external_review.reviewer_mandates set enabled=true,version=version+1 where reviewer_id=$1 and service_id=$2",[ops,base.serviceId]);
  expect(await recordExternalConnectionOperatorReview(db,request(),{...q,operatorReviewToken:p.operatorReviewToken})).toEqual({ok:false,code:'stale_proposal'});
  const now=await previewExternalConnectionOperatorReview(db,request(),q);if(!now.ok)throw Error('Missing renewed mandate');
  expect(await recordExternalConnectionOperatorReview(db,request(),{...q,operatorReviewToken:now.operatorReviewToken})).toEqual({ok:true,requestId:input.requestId,state:'operator-reviewed',version:2,effect:'none'});
  expect(await withdrawExternalConnectionRequest(db,who,api(input.requestId))).toEqual({ok:false,code:'state_changed'});
  expect(await submitExternalConnectionRequest(db,who,input)).toMatchObject({request:{state:'operator-reviewed',canWithdraw:false}});
  expect(await counts()).toEqual({aws:0,configuration:0,nativeOps:0});
 },t);
 it('will not consume an expired target review for a new UUID; only an already saved identical input remains historical and withdrawable',async()=>{
  const {workspaceId,actorId}=who;
  await db.query("update zenith_beta_customer.assignment set version=version+1,valid_from=clock_timestamp()-interval '1 minute',valid_until=clock_timestamp()+interval '3 seconds' where workspace_id=$1",[workspaceId]);
  const live=await form(db),receipt=await submitExternalConnectionRequest(db,who,live);expect(receipt).toMatchObject({request:{state:'requested'}});
  const waiting=await form(db,{...base,profile:'postgres-session-pooler'});await db.query('select pg_sleep(3.2)');
  expect(await submitExternalConnectionRequest(db,who,waiting)).toEqual({ok:false,code:'target_unconfirmed'});
  expect(await readExternalConnectionRequest(db,who,{...base,profile:'postgres-session-pooler',requestId:waiting.requestId})).toEqual({ok:true,request:null});
  expect(await submitExternalConnectionRequest(db,who,live)).toEqual(receipt);expect(await withdrawExternalConnectionRequest(db,{workspaceId,actorId},api(live.requestId))).toMatchObject({request:{state:'withdrawn'}});
 },t);
 it('survives populated migration reapply and denies schema/table/function privilege to public application roles; immutable history cannot be overwritten',async()=>{
  const isolated={...base,environmentId:'managed' as const};const testForm=await form(db,isolated);
  expect(await submitExternalConnectionRequest(db,who,testForm)).toMatchObject({request:{state:'requested'}});
  const before=await db.query('select request_id,version,state from zenith_external_review.history order by request_id,version');expect(before.length).toBeGreaterThan(0);
  await db.exec(await files('0046_external_connection_requests.sql'));
  expect(await db.query('select request_id,version,state from zenith_external_review.history order by request_id,version')).toEqual(before);
  const checked=await db.query<{denied:boolean}>(`select not has_schema_privilege(r,'zenith_external_review','USAGE') and not has_table_privilege(r,'zenith_external_review.requests','SELECT,INSERT,UPDATE,DELETE')
  and not has_table_privilege(r,'zenith_external_review.reviewer_mandates','SELECT,INSERT,UPDATE,DELETE') and not has_table_privilege(r,'zenith_external_review.history','SELECT,INSERT,UPDATE,DELETE') and not has_function_privilege(r,'zenith_external_review.guard_request()','EXECUTE') denied from unnest(array['anon','authenticated','service_role']) r`);
  expect(checked).toEqual([{denied:true},{denied:true},{denied:true}]);
  await expect(db.query("update zenith_external_review.history set changed_by='fake'")).rejects.toThrow(/append-only/);
  await expect(db.query("truncate table zenith_external_review.history")).rejects.toThrow(/cannot be truncated/);
  expect(await readExternalConnectionRequest(db,who,{...base,requestId:randomUUID()})).toEqual({ok:true,request:null});
 },t);
});
