/** Requires the existing independently installed local PG17 binary. Does not accept a DSN or reuse a server. */
import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import type {Sql} from '@/lib/controlplane/types';
import {readBasis} from '@/lib/beta/external-connections/requests/snapshot';
import {temporaryNativePostgres} from '../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres';
import {installRequestFixture,form,base,who,other,files,nativeRef} from './request.fixture';
import {submitExternalConnectionRequest,withdrawExternalConnectionRequest,readExternalConnectionRequest} from '@/lib/beta/external-connections/requests';
const pg=process.env.ZENITH_PHASE_C_TEST_PG_BIN;
// Pause only the real final SQL statement, after all the ordinary unmodified reads. The second
// client commits a fresh row while the first native transaction is open. No reader/decision is stubbed.
function pauseFinalStatement(a:Sql){
 let arrived!:()=>void,permit!:()=>void;
 const atInsert=new Promise<void>(r=>{arrived=r;}),resume=new Promise<void>(r=>{permit=r;});
 const wrapped:Sql={query:(q,args)=>a.query(q,args),tx:fn=>a.tx(tx=>{
  const gate:Sql={tx:cb=>tx.tx(cb),query:async <T>(q:string,args?:readonly unknown[])=>{
   if(q.includes('insert into zenith_external_review.requests(')){arrived();await resume;}return tx.query<T>(q,args);
  }};return fn(gate);
 })};return {wrapped,atInsert,permit};
}
describe.skipIf(!pg)('independent concurrent PostgreSQL connections; real constraints & default-deny privileges',()=>{
 it('serializes LAST request slot, lost-response identical retries, concurrent CAS withdrawal, and never writes release/0042',async()=>{
  const owned=await temporaryNativePostgres(pg!);
  try{
   const a=owned.db,b=await owned.connect();
   await installRequestFixture(a);
   const missing=await form(a),first=pauseFinalStatement(a);
   const pending=submitExternalConnectionRequest(first.wrapped,who,missing);await first.atInsert;
   try{await b.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext) values($1,$2,'fixture','fixture','unopened')",[who.workspaceId,nativeRef('DATABASE_URL')]);}finally{first.permit();}
   expect(await pending).toEqual({ok:false,code:'stale_proposal'});
   expect(await readExternalConnectionRequest(a,who,{...base,requestId:missing.requestId})).toEqual({ok:true,request:null});
   const source=await a.tx(tx=>readBasis(tx,who,base));
   const missingConfig=await form(a),second=pauseFinalStatement(a),pendingConfig=submitExternalConnectionRequest(second.wrapped,who,missingConfig);await second.atInsert;
   try{await b.query(`insert into public.beta_execution_config_bindings(workspace_id,project_id,environment_id,service_id,source_digest,mode,account_id,region,generation,state,bindings,observed_at,valid_until)
    values($1,$2,$3,$4,$5,'customer-owned','333333333333','ap-south-1',1,'revoked','{}'::jsonb,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour')`,[who.workspaceId,base.projectId,base.environmentId,base.serviceId,source.sourceDigest]);}finally{second.permit();}
   expect(await pendingConfig).toEqual({ok:false,code:'stale_proposal'});expect(await readExternalConnectionRequest(a,who,{...base,requestId:missingConfig.requestId})).toEqual({ok:true,request:null});
   const managed={...base,environmentId:'managed'},managedForm=await form(a,managed);
   expect(await submitExternalConnectionRequest(b,who,managedForm)).toMatchObject({request:{state:'requested',setup:'metadata-missing'}});
   expect(await withdrawExternalConnectionRequest(a,who,{...managed,requestId:managedForm.requestId,expectedVersion:1})).toMatchObject({request:{state:'withdrawn'}});
   const configBefore=await a.query('select generation,state from public.beta_execution_config_bindings');
   const distinct=await form(a), alternate={...distinct,requestId:randomUUID()};
   const [r,s]=await Promise.all([submitExternalConnectionRequest(a,who,distinct),submitExternalConnectionRequest(b,who,alternate)]);
   expect([r,s].filter(x=>x.ok)).toHaveLength(1);
   expect([r,s].filter(x=>!x.ok)).toEqual([{ok:false,code:'request_conflict'}]);
   const winner=r.ok?distinct:alternate;
   expect(await readExternalConnectionRequest(a,who,{...base,requestId:winner.requestId})).toMatchObject({request:{state:'requested',version:1}});
   const fo={...base,requestId:winner.requestId,expectedVersion:1};
   const [x,y]=await Promise.all([withdrawExternalConnectionRequest(a,who,fo),withdrawExternalConnectionRequest(b,who,fo)]);
   expect([x,y].filter(v=>v.ok)).toHaveLength(1);expect([x,y].filter(v=>!v.ok)).toEqual([{ok:false,code:'state_changed'}]);
   const f=await form(a);
   const [j,k]=await Promise.all([submitExternalConnectionRequest(a,who,f),submitExternalConnectionRequest(b,who,f)]);
   expect(j).toMatchObject({ok:true,request:{requestId:f.requestId,state:'requested'}});expect(k).toEqual(j);
   await a.query("update public.members set role='viewer' where workspace_id=$1 and id=$2",[who.workspaceId,who.actorId]);
   const remaining={...who,actorId:other};
   expect(await withdrawExternalConnectionRequest(b,remaining,{...base,requestId:f.requestId,expectedVersion:1})).toMatchObject({request:{state:'withdrawn',withdrawalReason:'requester-no-longer-admin'}});
   const audit=await a.query('select request_id,version,state,changed_by from zenith_external_review.history order by request_id,version');
   expect(audit).toHaveLength(6);
   expect(await a.query("select count(*)::integer n from zenith_execution.requests")).toEqual([{n:0}]);
   expect(await a.query('select generation,state from public.beta_execution_config_bindings')).toEqual(configBefore);
   expect(await a.query("select count(*)::integer n from platform.operations")).toEqual([{n:0}]);
   for(const role of ['anon','authenticated','service_role']){
    await expect(a.tx(async tx=>{await tx.query('set local role '+role);await tx.query('select request_id from zenith_external_review.requests');})).rejects.toThrow(/permission denied/);
   }
   await a.exec(await files('0046_external_connection_requests.sql'));
   expect(await a.query('select request_id,version,state,changed_by from zenith_external_review.history order by request_id,version')).toEqual(audit);
  }finally{await owned.cleanup();}
 },150_000);
});
