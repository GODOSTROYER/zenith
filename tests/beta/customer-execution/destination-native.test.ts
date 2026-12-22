/** Optionally run against an exclusively owned, authenticated disposable loopback PostgreSQL.
 * All roles, bytes, users and identities are synthetic. No provider access or credentials. */
import {describe,it,expect} from 'vitest';
import {temporaryNativePostgres} from '../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres';
import {migrateExecutionFixture} from '../self-service-execution/joined-setup.fixture';
import {seedSyntheticCustomerExecutionPolicy} from '../../_support/customer-execution-fixtures';
import {seedSyntheticCustomerReview} from '../../_support/customer-release-fixtures';
import {reviewCustomerAwsDestination,selectCustomerAwsDestination} from '@/lib/beta/customer-execution/destination';
import {readCustomerExecutionPolicy} from '@/lib/beta/customer-execution/policy';
const bin=process.env.ZENITH_PHASE_C_TEST_PG_BIN;
if(process.env.ZENITH_PHASE_C_NATIVE_REQUIRED==='1'&&!bin)throw Error('Test-owned native PostgreSQL required.');
describe.skipIf(!bin)('saved Local Sandbox → named customer AWS (native SQL)',()=>{
 it('checks signed actor and separately enrolled ownership; refuses occupied, stale, foreign or revoked targets without moving workloads',async()=>{
 const h=await temporaryNativePostgres(bin!);try{
  const db=h.db;await migrateExecutionFixture(db);
  const w='w',projectId='p',environmentId='e',productConnectionId='named',s={workspaceId:w,projectId,environmentId},c={projectId,environmentId,productConnectionId},admin={workspaceId:w,actorId:'a'},region='ap-south-1';
  await db.query("insert into public.workspaces(id,workspace_id,slug,name) values ('w','w','w','Test')");
  await db.query("insert into public.projects(id,workspace_id,slug,name) values ('p','w','p','Test')");
  await db.query("insert into public.members(id,workspace_id,role) values('a','w','admin'),('editor','w','editor')");
  await db.query("insert into public.connections(id,workspace_id,provider,status,data) values('local','w','sandbox','healthy',$1::text::jsonb),('named','w','aws','healthy',$2::text::jsonb)",
   [JSON.stringify({region:'local',label:'Local Sandbox',grantedPermissions:['No cloud access — the sandbox runs inside Zenith and simulates deployments.']}),JSON.stringify({region,label:'Engineering AWS',platformConnectionId:'native'})]);
  await db.query("insert into public.environments(id,workspace_id,project_id,class,connection_id,data) values('e','w','p','sandbox','local',$1::text::jsonb)",[JSON.stringify({region:'local',policies:{approvalRequired:false}})]);
  const get=()=>db.query("select connection_id,data->>'region' region,data->>'managementMode' mode from public.environments where id='e'");
  expect(await reviewCustomerAwsDestination(db,admin,c)).toMatchObject({ok:false,code:'denied'});
  await db.query("insert into zenith_execution.enrollments(workspace_id,actor_id,version,enabled,valid_until) values ('w','a',1,true,now()+interval '30 minutes')");
  expect(await reviewCustomerAwsDestination(db,admin,c)).toMatchObject({ok:false,code:'target_unavailable'});
  await seedSyntheticCustomerReview(db,{scope:s,productId:productConnectionId,nativeId:'native',region,accountId:'333333333333'});
  const enrolled=await seedSyntheticCustomerExecutionPolicy(db,s,productConnectionId);
  expect(enrolled.connectionId).toBe('native');expect(await db.tx(tx=>readCustomerExecutionPolicy(tx,s))).toBeNull();
  expect(await reviewCustomerAwsDestination(db,{workspaceId:'other',actorId:'a'},c)).toMatchObject({ok:false,code:'denied'});
  expect(await reviewCustomerAwsDestination(db,{workspaceId:w,actorId:'editor'},c)).toMatchObject({ok:false,code:'denied'});
  expect(await reviewCustomerAwsDestination(db,admin,{...c,productConnectionId:'unknown'})).toMatchObject({ok:false});
  const picked=await reviewCustomerAwsDestination(db,admin,c);if(!picked.ok)throw Error('Pristine selection denied: '+picked.code);
  expect(picked).toMatchObject({state:'available',accountLabel:'Engineering AWS',accountSuffix:'3333',previousRegion:'local',region,dispatchEnabled:false});
  expect(JSON.stringify(picked)).not.toMatch(/333333333333|externalId|role\//);expect(await get()).toEqual([{connection_id:'local',region:'local',mode:null}]);
  await db.query("insert into public.deployments(id,workspace_id,project_id,environment_id,revision_id,status) values('old','w','p','e','rev','failed')");
  expect(await selectCustomerAwsDestination(db,admin,{...c,choiceDigest:picked.choiceDigest})).toMatchObject({ok:false,code:'target_unavailable'});expect(await get()).toEqual([{connection_id:'local',region:'local',mode:null}]);
  await db.query("delete from public.deployments where id='old'");
  await db.query("update public.connections set version=version+1,data=jsonb_set(data,'{label}',to_jsonb('New saved name'::text)) where id='named'");
  expect(await selectCustomerAwsDestination(db,admin,{...c,choiceDigest:picked.choiceDigest})).toMatchObject({ok:false,code:'review_changed'});
  const again=await reviewCustomerAwsDestination(db,admin,c);if(!again.ok)throw Error('Fresh choice denied: '+again.code);
  const chosen=await selectCustomerAwsDestination(db,admin,{...c,choiceDigest:again.choiceDigest});expect(chosen).toMatchObject({ok:true,state:'selected',region,dispatchEnabled:false});
  expect(await get()).toEqual([{connection_id:'named',region,mode:'zenith_managed'}]);
  expect(await db.tx(tx=>readCustomerExecutionPolicy(tx,s))).toMatchObject({accountId:'333333333333',region,connectionId:'native'});
  expect(await selectCustomerAwsDestination(db,admin,{...c,choiceDigest:again.choiceDigest})).toEqual(chosen);
  expect(await db.query("select (select count(*) from zenith_execution.requests) requests,(select count(*) from public.deployments) deployments,(select count(*) from zenith_beta_customer.destination_intents) intents")).toMatchObject([{requests:0,deployments:0,intents:1}]);
  await db.query("update platform.provider_connections set revoked_at=now(),status='revoked' where id='native'");
  expect(await db.tx(tx=>readCustomerExecutionPolicy(tx,s))).toBeNull();expect(await reviewCustomerAwsDestination(db,admin,c)).toMatchObject({ok:false});
 }finally{await h.cleanup();}
 },90_000);
});
