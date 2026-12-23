import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {readEnvironmentSecretStatus} from '@/lib/view/environment-secret-status';
import {randomUUID} from 'node:crypto';
import {temporaryNativePostgres} from "../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres";
import {openPlatformDb,type PlatformDbHandle} from '@/lib/controlplane/db';
import {MAX_ENV_SECRET_BYTES} from '@/lib/beta/environment-secrets/custody';
import {readFreshEnrollmentInput} from '@/lib/secrets/environment-store/enrollment-http';
import {controller,grant,prepared,seed,setup,unwrap} from './fixture';

const endpoint='https://zenith.invalid/private-fixture-only';
function input(body:string|Uint8Array|ReadableStream<Uint8Array>,extra:HeadersInit={},signal?:AbortSignal){
 const headers=new Headers({'content-type':'application/json'});new Headers(extra).forEach((v,k)=>headers.set(k,v));
 return new Request(endpoint,{method:'POST',headers,body,duplex:'half',signal} as RequestInit);
}
const live=new AbortController().signal;
const local=90000;

describe('bounded write-only JSON capture',()=>{
 it('accepts a single JSON string split across UTF-8 and escape boundaries, preserving exact bytes',async()=>{
  const value='two\nथेंब ☂️ 👩‍🔬, "quoted" \\ ';
  const chunks=new TextEncoder().encode(JSON.stringify({value}));
  const request=input(new ReadableStream({start(c){for(const n of chunks)c.enqueue(Uint8Array.of(n));c.close();}}),
   {'content-type':'Application/JSON; charset="UTF-8"','content-length':String(chunks.length)});
  const result=await readFreshEnrollmentInput(request,live);
  try{expect(new TextDecoder().decode(result)).toBe(value);}finally{result.fill(0);}
 });
 it('accepts the 8 KiB decoded boundary even fully escaped',async()=>{
  const bytes=await readFreshEnrollmentInput(input('{"value":"'+('\\u0041'.repeat(MAX_ENV_SECRET_BYTES))+'"}'),live);
  try{expect(bytes.byteLength).toBe(MAX_ENV_SECRET_BYTES);}finally{bytes.fill(0);}
 });
 it.each([
  ['duplicate property','{"value":"a","value":"b"}'],['escaped duplicate','{"value":"a","val\\u0075e":"b"}'],
  ['extra field','{"value":"x","actor":"admin"}'],['object','{"value":{"value":"x"}}'],['array','{"value":["x"]}'],
  ['empty value','{"value":""}'],['NUL','{"value":"\\u0000"}'],['lone high surrogate','{"value":"\\ud800"}'],
  ['lone low surrogate','{"value":"\\udfff"}'],['Unicode replacement via malformed encoding',Uint8Array.from([123,34,118,97,108,117,101,34,58,34,255,34,125])],
  ['BOM',Uint8Array.from([239,187,191,...new TextEncoder().encode('{"value":"x"}')])],['missing end','{"value":"masked"'],
  ['trailing junk','{"value":"a"}  \nx'],['non-JSON whitespace','{"value":"a"}\u00a0'],['overlong UTF-8',JSON.stringify({value:'🪁'.repeat(2049)})],
 ] as const)('refuses %s with a fixed message',async(_case,body)=>{
  await expect(readFreshEnrollmentInput(input(body),live)).rejects.toThrow(/^Private environment secret operation not confirmed$/);
 });
 it.each([
  ['compression',{'content-encoding':'gzip'}],['multipart',{'content-type':'multipart/form-data'}],
  ['wrong charset',{'content-type':'application/json;charset=utf-16'}],['invalid length',{'content-length':'1e3'}],
  ['announced wire oversize',{'content-length':'49999'}],
 ] as const)('rejects %s without touching body',async(_case,headers)=>{
  const request=input('{"value":"synthetic"}',headers as HeadersInit);
  await expect(readFreshEnrollmentInput(request,live)).rejects.toThrow();expect(request.bodyUsed).toBe(false);
 });
 it('enforces byte ceilings as streamed with or without a length and detects short bodies',async()=>{
  for(const [body,header] of [['{"value":"synthetic"}','5'],['{"value":"x"}','100'],
    [' '.repeat(6*MAX_ENV_SECRET_BYTES+65),null]] as const){
   const request=input(body,header===null?{}:{'content-length':header});
   await expect(readFreshEnrollmentInput(request,live)).rejects.toThrow();
  }
 });
 it('refuses a locked body or a zero-byte stream chunk without spinning',async()=>{
  const locked=input('{"value":"synthetic"}'),reader=locked.body!.getReader();
  try{await expect(readFreshEnrollmentInput(locked,live)).rejects.toThrow(/^Private environment secret operation not confirmed$/);expect(locked.bodyUsed).toBe(false);}
  finally{reader.releaseLock();}
  let cancelled=false;
  const empty=input(new ReadableStream({pull(c){c.enqueue(new Uint8Array(0));},cancel(){cancelled=true;}},{highWaterMark:0}));
  await expect(readFreshEnrollmentInput(empty,live)).rejects.toThrow(/^Private environment secret operation not confirmed$/);expect(cancelled).toBe(true);
 });
 it('cancels a pending body read on abort without exposing a framework cancellation reason',async()=>{
  const ctrl=new AbortController();let cancelled=false;
  const request=input(new ReadableStream({pull(){},cancel(){cancelled=true;}}),{},ctrl.signal);
  const reading=readFreshEnrollmentInput(request,ctrl.signal);ctrl.abort('untrusted synthetic detail');
  await expect(reading).rejects.toThrow(/^Private environment secret operation not confirmed$/);expect(cancelled).toBe(true);
 });
});

describe('private reviewed fresh write: independently authorized native source, no HTTP route or runtime binding',()=>{
 let db:PlatformDbHandle;
 beforeAll(async()=>{db=await openPlatformDb({kind:'pglite',migrate:false});await setup(db);},local);
 afterAll(async()=>{await db?.close();});
 const body=()=>input(JSON.stringify({value:'borrowed mock input, never a deployed credential'}));
 it('admits exact native reviewed scope; returns only recording metadata and never reads duplicate input after acknowledgement loss',async()=>{
  const {a,b,actor}=await seed(db,'wire-valid');const {store,labels}=controller(db,a.workspaceId,actor);
  const {q}=await prepared(store,a,'enroll',0);
  const other=body();expect((await store.commitReviewedFresh(b,q.operationId,other)).ok).toBe(false);expect(other.bodyUsed).toBe(false);
  const request=body(),rec=unwrap(await store.commitReviewedFresh(a,q.operationId,request));
  expect(request.bodyUsed).toBe(true);expect(rec).toEqual({state:'stored',generation:1,recordedAt:expect.any(String),delivery:'not-established'});
  expect(labels).toHaveLength(1);
  const retry=input('{"value":"different mock payload"}');expect(await store.commitReviewedFresh(a,q.operationId,retry)).toEqual({ok:false,code:'not_confirmed'});
  expect(retry.bodyUsed).toBe(false);expect(unwrap(await store.readEnrollmentRecord(a,q.operationId))).toEqual(rec);
  expect(unwrap(await store.readEnrollmentRecord(b,q.operationId))).toBeNull();expect(labels).toHaveLength(1);
  const rotate=await prepared(store,a,'rotate',1),r=unwrap(await store.commitReviewedFresh(a,rotate.q.operationId,body()));
  expect(r.generation).toBe(2);expect(unwrap(await store.readStatus(b)).state).toBe('absent');
  expect(unwrap(await store.readEnrollmentRecord(a,q.operationId))).toEqual(rec); // historical, not current generation
  expect(await db.query('select count(*)::int n from public.beta_execution_config_bindings')).toEqual([{n:0}]);
 },local);
 it('never consumes bytes for an absent intent, downgraded/foreign identity, stale mandate or explicit retirement',async()=>{
  const {a,b,actor}=await seed(db,'wire-denied');const {store,state,labels}=controller(db,a.workspaceId,actor);
  const {q}=await prepared(store,a,'enroll',0);
  async function denied(target:typeof a,id:string){const req=body();expect((await store.commitReviewedFresh(target,id,req)).ok).toBe(false);expect(req.bodyUsed).toBe(false);}
  await denied(a,randomUUID());await denied(b,q.operationId);
  state.role='aal1';await denied(a,q.operationId);state.role='aal2';
  state.actor='editor-wire-denied';await denied(a,q.operationId);state.actor=actor;
  await grant(db,a,actor,false);await denied(a,q.operationId);await grant(db,a,actor,true);await denied(a,q.operationId);
  expect(labels).toHaveLength(0);const fresh=await prepared(store,a,'enroll',0);unwrap(await store.commitReviewedFresh(a,fresh.q.operationId,body()));
  const retire=await prepared(store,a,'retire',1);await denied(a,retire.q.operationId);
  expect(unwrap(await store.readStatus(a)).state).toBe('stored'); // the fresh endpoint never tombstones
 },local);
 it('rechecks native authority after bytes arrive; slow inputs cannot monopolize a slot or commit after a revoke',async()=>{
  const {a,actor}=await seed(db,'wire-held');const {store,labels}=controller(db,a.workspaceId,actor);
  const {q}=await prepared(store,a,'enroll',0),other=await prepared(store,a,'enroll',0);
  let release!:()=>void,started!:()=>void;const gate=new Promise<void>(r=>{release=r;}),reading=new Promise<void>(r=>{started=r;});
  const waiting=input(new ReadableStream({async pull(c){started();await gate;c.enqueue(new TextEncoder().encode('{"value":"late synthetic sample"}'));c.close();}},{highWaterMark:0}));
  const attempt=store.commitReviewedFresh(a,q.operationId,waiting);await reading;
  const concurrent=body();expect(await store.commitReviewedFresh(a,other.q.operationId,concurrent)).toEqual({ok:false,code:'unavailable'});expect(concurrent.bodyUsed).toBe(false);
  await grant(db,a,actor,false);release();expect((await attempt).ok).toBe(false);expect(labels).toHaveLength(0);
  await grant(db,a,actor,true);expect(unwrap(await store.readEnrollmentRecord(a,q.operationId))).toBeNull();
  const next=await prepared(store,a,'enroll',0);expect(unwrap(await store.commitReviewedFresh(a,next.q.operationId,body())).generation).toBe(1);
 },local);
 it('projects native status into the existing display contract, expiring with the verified session, never a provider or legacy claim',async()=>{
  const {a,b,actor}=await seed(db,'wire-display'),{store,state}=controller(db,a.workspaceId,actor);
  const client={scope:{...a,principalId:actor},workspaceRole:'admin',access:'scoped-read',epoch:5} as const;
  const read=()=>store.readHumanStatus(a);
  state.deadline=Date.now()+45000;
  const empty=unwrap(await read());expect(Date.parse(empty.validUntil)).toBeLessThanOrEqual(state.deadline);
  expect(readEnvironmentSecretStatus(client,5,empty,Date.now())).toMatchObject({kind:'observed',source:{state:'not-enrolled'}});
  expect(readEnvironmentSecretStatus(client,5,empty,Date.parse(empty.validUntil))).toEqual({kind:'unavailable'});
  const {q}=await prepared(store,a,'enroll',0);unwrap(await store.commitReviewedFresh(a,q.operationId,body()));
  const active=unwrap(await read());expect(active).toEqual({format:'zenith.environment-secret.metadata.v1',scope:{...a,principalId:actor},
   checkedAt:expect.any(String),validUntil:expect.any(String),source:{state:'active',generation:1,updatedAt:expect.any(String)},
   legacy:'not-checked',delivery:'not-established',effect:'none'});
  expect(readEnvironmentSecretStatus(client,5,active,Date.now())).toMatchObject({kind:'observed',source:{state:'active',generation:1}});
  expect(unwrap(await store.readHumanStatus(b)).source).toEqual({state:'not-enrolled'});
  state.role='aal1';expect(await read()).toEqual({ok:false,code:'not_authorized'});state.role='aal2';
  // A new incarnation of the project cannot turn old stored bytes into current evidence.
  await db.query('update public.projects set data=data where id=$1',[a.projectId]);expect((await read()).ok).toBe(false);
  await grant(db,a,actor);expect(unwrap(await read()).source).toMatchObject({state:'requires-reenrollment',generation:1});
  const retire=await prepared(store,a,'retire',1);unwrap(await store.commit(a,retire.q.operationId));
  expect(unwrap(await read()).source).toMatchObject({state:'retired',generation:2});
 },local);
 it('derives the named consequence and expiry from the native slot; review alone changes nothing and has no authority or version fields',async()=>{
  const {a,b,actor}=await seed(db,'wire-human'),{store,labels}=controller(db,a.workspaceId,actor);
  const first=unwrap(await store.reviewHumanChange(a,'store'));
  expect(Object.keys(first).sort()).toEqual(['consequence','expiresAt','operationId']);
  expect(first).toMatchObject({consequence:'enroll',operationId:expect.stringMatching(/^[a-f0-9-]{36}$/)});expect(Date.parse(first.expiresAt)).toBeGreaterThan(Date.now());
  expect((await store.reviewHumanChange(a,{change:'store',expectedGeneration:10})).ok).toBe(false);expect((await store.reviewHumanChange(a,'retire')).ok).toBe(false);
  expect(unwrap(await store.readHumanStatus(a)).source.state).toBe('not-enrolled');expect(labels).toHaveLength(0);
  const wrong=input('{}');expect((await store.commitReviewedRetire(a,first.operationId,wrong)).ok).toBe(false);expect(wrong.bodyUsed).toBe(false);
  expect(unwrap(await store.commitReviewedFresh(a,first.operationId,body()))).toMatchObject({state:'stored',generation:1});
  const replacement=unwrap(await store.reviewHumanChange(a,'store')),retire=unwrap(await store.reviewHumanChange(a,'retire'));
  expect(replacement.consequence).toBe('replace');expect(retire.consequence).toBe('retire');expect(new Set([first.operationId,replacement.operationId,retire.operationId]).size).toBe(3);
  const fresh=body();expect((await store.commitReviewedFresh(a,retire.operationId,fresh)).ok).toBe(false);expect(fresh.bodyUsed).toBe(false);
  const sibling=input('{}');expect((await store.commitReviewedRetire(b,retire.operationId,sibling)).ok).toBe(false);expect(sibling.bodyUsed).toBe(false);
  for(const payload of ['{"value":"no"}','{"confirm":true}','[]','null','', ' '.repeat(33)+'{}']){
   expect(await store.commitReviewedRetire(a,retire.operationId,input(payload))).toEqual({ok:false,code:'invalid'});
  }
  expect(unwrap(await store.readEnrollmentRecord(a,retire.operationId))).toBeNull();expect(labels).toHaveLength(1);
  const tombstone=unwrap(await store.commitReviewedRetire(a,retire.operationId,input(' \n{ \t }\r\n')));
  expect(tombstone).toEqual({state:'retired',generation:2,recordedAt:expect.any(String),delivery:'not-established'});
  const replay=input('{}');expect(await store.commitReviewedRetire(a,retire.operationId,replay)).toEqual({ok:false,code:'not_confirmed'});
  expect(replay.bodyUsed).toBe(false);expect(unwrap(await store.readEnrollmentRecord(a,retire.operationId))).toEqual(tombstone);
  const replaced=body();expect((await store.commitReviewedFresh(a,replacement.operationId,replaced)).ok).toBe(false);expect(replaced.bodyUsed).toBe(false);
  const again=unwrap(await store.reviewHumanChange(a,'store'));expect(again.consequence).toBe('re-enroll');
  expect(unwrap(await store.commitReviewedFresh(a,again.operationId,body()))).toMatchObject({state:'stored',generation:3});
  expect(labels).toHaveLength(2);expect(unwrap(await store.readHumanStatus(b)).source).toEqual({state:'not-enrolled'});
 },local);
 it('a removed, ambiguous, or project-shared declaration is not a confirmed empty slot even if a new mandate exists',async()=>{
  const {a,actor}=await seed(db,'wire-declared'),{store}=controller(db,a.workspaceId,actor);
  const earlier=unwrap(await store.reviewHumanChange(a,'store'));
  for(const env of [[],[{key:a.key,secretRef:'vault:'+a.projectId+'/web/'+a.key}],
   [{key:a.key,secretRef:'envslot:v1/'+a.projectId+'/web/'+a.key},{key:a.key,value:'duplicate fixture'}]]){
   await db.query('update public.projects set data=$2::text::jsonb where id=$1',[a.projectId,JSON.stringify({workingManifest:{services:[{id:a.serviceId,env}]}})]);
   await grant(db,a,actor);
   expect(await store.readHumanStatus(a)).toEqual({ok:false,code:'not_authorized'});expect((await store.reviewHumanChange(a,'store')).ok).toBe(false);
   expect(await store.readEnrollmentRecord(a,earlier.operationId)).toEqual({ok:false,code:'not_authorized'});
   const req=body();expect((await store.commitReviewedFresh(a,earlier.operationId,req)).ok).toBe(false);expect(req.bodyUsed).toBe(false);
  }
 },local);
 it('expired native review or native retirement changed in flight never interprets the body as authority',async()=>{
  const {a,actor}=await seed(db,'wire-expiry'),{store,state}=controller(db,a.workspaceId,actor);
  state.deadline=Date.now()+750;const short=unwrap(await store.reviewHumanChange(a,'store'));delete state.deadline;
  await new Promise(r=>setTimeout(r,Math.max(0,Date.parse(short.expiresAt)-Date.now()+20)));
  const stale=body();expect((await store.commitReviewedFresh(a,short.operationId,stale)).ok).toBe(false);expect(stale.bodyUsed).toBe(false);
  const start=unwrap(await store.reviewHumanChange(a,'store'));unwrap(await store.commitReviewedFresh(a,start.operationId,body()));
  const retire=unwrap(await store.reviewHumanChange(a,'retire'));
  let release!:()=>void,opened!:()=>void;const pause=new Promise<void>(r=>{release=r;}),reading=new Promise<void>(r=>{opened=r;});
  const confirmation=input(new ReadableStream({async pull(c){opened();await pause;c.enqueue(new TextEncoder().encode('{}'));c.close();}},{highWaterMark:0}));
  const tryRetire=store.commitReviewedRetire(a,retire.operationId,confirmation);await reading;
  try{await grant(db,a,actor,false);}finally{release();}
  expect((await tryRetire).ok).toBe(false);await grant(db,a,actor);
  expect(unwrap(await store.readHumanStatus(a)).source).toMatchObject({state:'active',generation:1});
  expect(unwrap(await store.readEnrollmentRecord(a,retire.operationId))).toBeNull();
 },local);
 it('aborted, malformed and overlong synthetic input has no stored transition and never reaches the sealer',async()=>{
  const {a,actor}=await seed(db,'wire-invalid');const {store,labels}=controller(db,a.workspaceId,actor);const {q}=await prepared(store,a,'enroll',0);
  const ctrl=new AbortController();ctrl.abort('not a response');const aborted=input('{"value":"x"}',{},ctrl.signal);
  expect((await store.commitReviewedFresh(a,q.operationId,aborted)).ok).toBe(false);expect(aborted.bodyUsed).toBe(false);
  for(const request of [input('{"value":"anything","source":"legacy"}'),input(JSON.stringify({value:'a'.repeat(MAX_ENV_SECRET_BYTES+1)}))]){
   expect(await store.commitReviewedFresh(a,q.operationId,request)).toEqual({ok:false,code:'invalid'});
  }
  expect(labels).toHaveLength(0);expect(unwrap(await store.readEnrollmentRecord(a,q.operationId))).toBeNull();
 },local);
});

const localPg=process.env.ZENITH_PHASE_C_TEST_PG_BIN;
describe.skipIf(!localPg)('reviewed fresh writes with independent, newly initialized loopback PostgreSQL connections',()=>{
 let cluster:Awaited<ReturnType<typeof temporaryNativePostgres>>,peer:Awaited<ReturnType<typeof cluster.connect>>;
 beforeAll(async()=>{cluster=await temporaryNativePostgres(localPg!);await setup(cluster.db);peer=await cluster.connect();},local);
 afterAll(async()=>{await cluster?.cleanup();});
 it('holds no DB lock while waiting for the browser; revocation wins before custody and sibling enrollment remains independent',async()=>{
  const db=cluster.db,{a,b,actor}=await seed(db,'native-wire');
  const first=controller(db,a.workspaceId,actor),second=controller(peer,a.workspaceId,actor);
  const {q}=await prepared(first.store,a,'enroll',0);
  let resume!:()=>void,started!:()=>void;const gate=new Promise<void>(r=>{resume=r;}),read=new Promise<void>(r=>{started=r;});
  const req=input(new ReadableStream({async pull(c){started();await gate;c.enqueue(new TextEncoder().encode('{"value":"late sample"}'));c.close();}},{highWaterMark:0}));
  const writing=first.store.commitReviewedFresh(a,q.operationId,req);await read;
  try{
   // If an application transaction still owns the mandate while waiting for bytes, this times out.
   await peer.tx(async tx=>{await tx.query("set local lock_timeout='1200ms'");await grant(tx,a,actor,false);});
   const sibling=await prepared(second.store,b,'enroll',0);
   expect(unwrap(await second.store.commitReviewedFresh(b,sibling.q.operationId,input('{"value":"sibling sample"}'))).generation).toBe(1);
  }finally{resume();}
  expect((await writing).ok).toBe(false);expect(first.labels).toHaveLength(0);
  await grant(peer,a,actor,true);
  expect(unwrap(await second.store.readEnrollmentRecord(a,q.operationId))).toBeNull();
  const stale=input('{"value":"do not inspect"}');expect((await second.store.commitReviewedFresh(a,q.operationId,stale)).ok).toBe(false);expect(stale.bodyUsed).toBe(false);
 },local);
 it('a real committed write with a lost ACK recovers through metadata on a second connection, never by replaying a value',async()=>{
  const db=cluster.db,{a,b,actor}=await seed(db,'native-ack');const loss:{operation?:string}={};
  const first=controller(db,a.workspaceId,actor,async()=>{
   if(!loss.operation)return;
   const r=await peer.query('select 1 from zenith_env_secrets.receipts where workspace_id=$1 and operation_id=$2::uuid',[a.workspaceId,loss.operation]);
   if(r.length)throw Error('synthetic lost acknowledgement');
  }),recovery=controller(peer,a.workspaceId,actor);
  const {q}=await prepared(first.store,a,'enroll',0);loss.operation=q.operationId;
  const req=input('{"value":"first synthetic value"}');
  expect(await first.store.commitReviewedFresh(a,q.operationId,req)).toEqual({ok:false,code:'not_confirmed'});expect(req.bodyUsed).toBe(true);
  const retry=input('{"value":"different synthetic value"}');
  expect(await recovery.store.commitReviewedFresh(a,q.operationId,retry)).toEqual({ok:false,code:'not_confirmed'});
  expect(retry.bodyUsed).toBe(false);expect(recovery.labels).toHaveLength(0);
  expect(unwrap(await recovery.store.readEnrollmentRecord(a,q.operationId))).toEqual({state:'stored',generation:1,recordedAt:expect.any(String),delivery:'not-established'});
  expect(unwrap(await recovery.store.readEnrollmentRecord(b,q.operationId))).toBeNull();
  expect(await peer.query('select count(*)::int n from zenith_env_secrets.versions where workspace_id=$1',[a.workspaceId])).toEqual([{n:1}]);
 },local);
});
