import {afterAll,beforeAll,describe,expect,it,vi} from 'vitest';
import {randomUUID} from 'node:crypto';
import {openPlatformDb,type PlatformDbHandle} from '@/lib/controlplane/db';
import {controller,declaration,grant,issued,migration,names,prepared,seed,setup,storeFresh,unwrap} from './fixture';
let db:PlatformDbHandle;
const local=75000,pinned=async(epoch:number)=>db.query("insert into platform.recovery_epochs(epoch,kind,actor,reason,restore_run_id,prior_epoch,observed_epoch) values($1,'restore','local-fixture','test only',$2,$3,$3)",[epoch,'envfixture-'+epoch,epoch-1]);
beforeAll(async()=>{db=await openPlatformDb({kind:'pglite',migrate:false});await setup(db);},local);
afterAll(async()=>{await db?.close();});
describe('0047 private source custody — no provider, no legacy fallback, no execution or connector effects',()=>{
 it('isolates equal logical keys by native environment/project and never consumes shared legacy ciphertext or attaches delivery',async()=>{
  const {a,b,c,foreign,actor}=await seed(db,'scope');const {store,labels}=controller(db,a.workspaceId,actor);
  expect(declaration(a)).toBe(declaration(b));expect(declaration(a)).not.toBe(declaration(c));
  await db.query("insert into public.secrets(workspace_id,ref,iv,auth_tag,ciphertext) values($1,$2,'legacy','test-only','untouched')",[a.workspaceId,'vault:'+a.projectId+'/web/DATABASE_URL']);
  for(const s of [a,b,c])expect(unwrap(await store.readStatus(s))).toMatchObject({state:'absent',slotId:null,generation:0,versionId:null});
  expect(await store.readStatus(foreign)).toEqual({ok:false,code:'not_authorized'});
  const mixedA=await issued(store,a,'enroll',0),mixedB=await prepared(store,b,'enroll',0);
  expect(await store.commit(b,mixedB.q.operationId,mixedA.h)).toEqual({ok:false,code:'not_confirmed'});
  expect(unwrap(await store.readReceipt(b,mixedB.q.operationId))).toBeNull();expect(unwrap(await store.readStatus(a)).state).toBe('absent');
  labels.length=0; // Verify the four subsequent successful independently scoped enrollments/rotation below.
  const ra=await storeFresh(store,a,'enroll',0),rb=await storeFresh(store,b,'enroll',0),rc=await storeFresh(store,c,'enroll',0);
  expect(new Set([ra.slotId,rb.slotId,rc.slotId]).size).toBe(3);expect(new Set([ra.versionId,rb.versionId,rc.versionId]).size).toBe(3);
  const before=unwrap(await store.readStatus(b)),next=await storeFresh(store,a,'rotate',1);
  expect(next).toMatchObject({slotId:ra.slotId,generation:2});expect(next.versionId).not.toBe(ra.versionId);
  expect(unwrap(await store.readStatus(b))).toEqual(before);expect(unwrap(await store.readReceipt(b,ra.operationId))).toBeNull();
  expect(labels.map(x=>x.referenceLabel)).toEqual([ra,rb,rc,next].map((r,j)=>{const s=[a,b,c,a][j];
    return 'vault-env:v1/'+[s.projectId,s.environmentId,s.serviceId,s.key,'versions',r.versionId,'generations',r.generation].join('/');}));
  expect(await db.query("select ciphertext from public.secrets where workspace_id=$1",[a.workspaceId])).toEqual([{ciphertext:'untouched'}]);
  expect(await db.query('select count(*)::integer n from public.beta_execution_config_bindings')).toEqual([{n:0}]);
  expect(await db.query('select count(*)::integer n from zenith_external_review.requests')).toEqual([{n:0}]);
  expect(await db.query('select count(*)::integer n from platform.operations')).toEqual([{n:0}]);
  const publicProjection=unwrap(await store.readStatus(a));expect(Object.keys(publicProjection).sort()).toEqual(['generation','recordedEpoch','recoveryEpoch','slotId','state','updatedAt','versionId']);
 },local);
 it('reconciles only the original UUID after lost acknowledgement, tombstones are not unretired, new enrollment requires fresh bytes',async()=>{
  const {a,b,actor}=await seed(db,'replay');const {store}=controller(db,a.workspaceId,actor);
  const t=await issued(store,a,'enroll',0),receipt=unwrap(await store.commit(a,t.q.operationId,t.h));
  expect(unwrap(await store.readReceipt(a,t.q.operationId))).toEqual(receipt);
  expect(unwrap(await store.prepare(a,t.q))).toEqual({kind:'recorded',receipt});
  expect(await store.commit(a,t.q.operationId,{})).toMatchObject({ok:false});expect(unwrap(await store.commit(a,t.q.operationId))).toEqual(receipt);
  expect(await store.prepare(b,t.q)).toMatchObject({ok:false});
  const r=await prepared(store,a,'retire',1);expect(r.p.expectation).toBeNull();
  expect(unwrap(await store.commit(a,r.q.operationId))).toMatchObject({slotId:receipt.slotId,state:'retired',versionId:null,generation:2});
  expect(unwrap(await store.readStatus(a))).toMatchObject({state:'retired',generation:2,versionId:null});
  expect(await store.prepare(a,{action:'rotate',expectedGeneration:2,recoveryEpoch:0,operationId:randomUUID()})).toMatchObject({ok:false});
  const fresh=await issued(store,a,'enroll',2);expect(await store.commit(a,fresh.q.operationId,t.h)).toEqual({ok:false,code:'not_confirmed'});
  expect(unwrap(await store.commit(a,fresh.q.operationId,fresh.h))).toMatchObject({state:'stored',generation:3,slotId:receipt.slotId});
  expect(unwrap(await store.readReceipt(a,t.q.operationId))).toEqual(receipt);
  expect(await db.query('select generation from zenith_env_secrets.versions where workspace_id=$1 order by generation',[a.workspaceId])).toEqual([{generation:1},{generation:3}]);
 },local);
 it('requires the actual canonical logical declaration, not a reserved name, duplicate service/key, literal, legacy ref or mismatched path',async()=>{
  const {a,actor}=await seed(db,'declaration');const {store}=controller(db,a.workspaceId,actor);
  for(const siblings of [
    [{id:'web',env:[{key:a.key,secretRef:'vault:'+a.projectId+'/web/'+a.key}]}],
    [{id:'web',env:[{key:a.key,value:'not-a-secret-binding'}]}],
    [{id:'web',env:[{key:a.key,secretRef:declaration(a)},{key:a.key,value:'conflict'}]}],
    [{id:'web',env:[{key:a.key,secretRef:declaration(a),value:'conflict'}]}],
    [{id:'web',env:[{key:a.key,secretRef:declaration(a)}]},{id:'web',env:[]}],
    [{id:'web',env:[{key:a.key,secretRef:declaration({...a,projectId:'other'})}]}],
  ]){
   await db.query("update public.projects set data=$2::text::jsonb where id=$1",[a.projectId,JSON.stringify({workingManifest:{services:siblings}})]);
   await grant(db,a,actor);expect((await store.prepare(a,{action:'enroll',expectedGeneration:0,recoveryEpoch:0,operationId:randomUUID()})).ok).toBe(false);
  }
  expect(await store.readStatus({...a,key:'AWS_SECRET_ACCESS_KEY'})).toEqual({ok:false,code:'invalid'});
  expect(await store.readStatus({...a,role:'admin'})).toEqual({ok:false,code:'invalid'});
  expect(await db.query('select count(*)::int n from zenith_env_secrets.versions where workspace_id=$1',[a.workspaceId])).toEqual([{n:0}]);
 },local);
 it('revoking membership/mandate and restoring either never revives already issued operations; wrong administrator or insufficient assurance yields no hint',async()=>{
  const {a,actor}=await seed(db,'authority');const {store,state}=controller(db,a.workspaceId,actor);
  const t=await issued(store,a,'enroll',0);
  state.role='aal1';expect(await store.readStatus(a)).toEqual({ok:false,code:'not_authorized'});state.role='aal2';
  state.actor='editor-authority';expect(await store.readReceipt(a,t.q.operationId)).toEqual({ok:false,code:'not_authorized'});state.actor=actor;
  await grant(db,a,actor,false);expect(await store.readStatus(a)).toEqual({ok:false,code:'not_authorized'});
  await grant(db,a,actor,true);expect(await store.commit(a,t.q.operationId,t.h)).toEqual({ok:false,code:'stale'});
  const u=await issued(store,a,'enroll',0);
  await db.query("update public.members set role='viewer' where id=$1 and workspace_id=$2",[actor,a.workspaceId]);
  expect((await store.readStatus(a)).ok).toBe(false);
  await db.query("update public.members set role='admin' where id=$1 and workspace_id=$2",[actor,a.workspaceId]);
  expect((await store.readStatus(a)).ok).toBe(false);await grant(db,a,actor);expect(await store.commit(a,u.q.operationId,u.h)).toEqual({ok:false,code:'stale'});
  expect(unwrap(await store.readStatus(a))).toMatchObject({state:'absent',generation:0});
 },local);
 it('an orphaned workspace or same-id recreation never resurrects its old active version or pending grant; another workspace is untouched',async()=>{
  const {a,actor}=await seed(db,'orphan'),peer=await seed(db,'separate');const {store}=controller(db,a.workspaceId,actor);
  const peerStore=controller(db,peer.a.workspaceId,peer.actor).store;
  const original=await storeFresh(store,a,'enroll',0),other=await storeFresh(peerStore,peer.a,'enroll',0),next=await issued(store,a,'rotate',1);
  await db.query('delete from public.workspaces where id=$1',[a.workspaceId]);
  expect((await store.readStatus(a)).ok).toBe(false);
  await db.query("insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,'New incarnation')",[a.workspaceId]);
  expect((await store.readStatus(a)).ok).toBe(false);await grant(db,a,actor);
  expect(unwrap(await store.readStatus(a))).toMatchObject({state:'requires-reenrollment',generation:1,versionId:null});
  expect((await store.commit(a,next.q.operationId,next.h)).ok).toBe(false);
  const fresh=await storeFresh(store,a,'enroll',1);expect(fresh.versionId).not.toBe(original.versionId);
  expect(unwrap(await peerStore.readStatus(peer.a))).toMatchObject({versionId:other.versionId,generation:1,state:'stored'});
 },local);
 it('protects SQL histories/ACL and rolls back incomplete direct private writes, then accepts normal atomic enrollment on populated-migration replay',async()=>{
  const {a,actor}=await seed(db,'integrity');const {store}=controller(db,a.workspaceId,actor);
  const orig=await storeFresh(store,a,'enroll',0),attempt=await prepared(store,a,'rotate',1),i=attempt.p.expectation!;
  const raw=()=>db.tx(async tx=>{
   await tx.query("select set_config('zenith_env_secret.transfer_deadline_ms',$1,true)",[String(Date.now()+20000)]);
   await tx.query(`insert into zenith_env_secrets.versions(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id,
    generation,version_id,recovery_epoch,lineage_id,issuer_id,key_generation,envelope_format,iv,auth_tag,sealed_bytes)
    select workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id,prior_generation+1,proposed_version_id,recovery_epoch,
    lineage_id,issuer_id,key_generation,'env-secret-custody.v1',decode(repeat('00',12),'hex'),decode(repeat('01',16),'hex'),decode('02','hex')
    from zenith_env_secrets.intents where workspace_id=$1 and operation_id=$2::uuid`,[a.workspaceId,attempt.q.operationId]);
  });
  await expect(raw()).rejects.toThrow(/not committed together/i);
  const retireOnly=await prepared(store,a,'retire',1);
  await expect(db.tx(async tx=>{
   await tx.query("select set_config('zenith_env_secret.transfer_deadline_ms',$1,true)",[String(Date.now()+20000)]);
   await tx.query(`insert into zenith_env_secrets.receipts(workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id,generation,
    version_id,recorded_epoch,actor_id,state) select workspace_id,project_id,environment_id,service_id,key_name,operation_id,slot_id,prior_generation+1,
    null,recovery_epoch,actor_id,'retired' from zenith_env_secrets.intents where workspace_id=$1 and operation_id=$2::uuid`,[a.workspaceId,retireOnly.q.operationId]);
  })).rejects.toThrow(/not committed together/i);
  expect(unwrap(await store.readReceipt(a,retireOnly.q.operationId))).toBeNull();
  expect(unwrap(await store.readReceipt(a,attempt.q.operationId))).toBeNull();
  expect(unwrap(await store.readStatus(a))).toMatchObject({generation:1,versionId:orig.versionId});
  for(const role of ['anon','authenticated','service_role']){
   expect(await db.query(`select has_schema_privilege($1,'zenith_env_secrets','usage') allowed`,[role])).toEqual([{allowed:false}]);
   for(const table of ['writer_mandates','intents','slots','versions','receipts'])expect(await db.query(
    "select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') allowed",[role,'zenith_env_secrets.'+table])).toEqual([{allowed:false}]);
   await expect(db.tx(async tx=>{await tx.query('set local role '+role);await tx.query('select version_id from zenith_env_secrets.versions');})).rejects.toThrow(/permission denied/i);
  }
  await expect(db.query('update zenith_env_secrets.versions set key_generation=2 where version_id=$1',[orig.versionId])).rejects.toThrow(/append-only/i);
  await expect(db.query('truncate zenith_env_secrets.receipts cascade')).rejects.toThrow(/append-only/i);
  expect(await db.query('select id from public.workspaces where id=$1',[a.workspaceId])).toEqual([{id:a.workspaceId}]);
  const h=await store.freshEnrollment.issue({...i,bytes:new TextEncoder().encode('fresh after rejected partial')});
  expect(unwrap(await store.commit(a,attempt.q.operationId,h))).toMatchObject({generation:2});
  const before=unwrap(await store.readStatus(a));await db.exec(await migration());expect(unwrap(await store.readStatus(a))).toEqual(before);
  expect(await db.query('select count(*)::int n from zenith_env_secrets.receipts where workspace_id=$1',[a.workspaceId])).toEqual([{n:2}]);
 },local);
 it('rejects host/DB maintenance and old native write-fence after maintenance returns to off',async()=>{
  const {a,actor}=await seed(db,'freeze');const {store}=controller(db,a.workspaceId,actor),t=await issued(store,a,'enroll',0);
  vi.stubEnv('ZENITH_MAINTENANCE_MODE','read_only');
  try{expect((await store.commit(a,t.q.operationId,t.h)).ok).toBe(false);}finally{vi.unstubAllEnvs();}
  await db.query("insert into platform.ops_maintenance(id,mode,reason,version,updated_by) values('global','read_only','test only',1,'local') on conflict(id) do update set mode='read_only',version=ops_maintenance.version+1,reason='test only'");
  expect((await store.commit(a,t.q.operationId,t.h)).ok).toBe(false);expect((await store.readStatus(a)).ok).toBe(true);
  await db.query("update platform.ops_maintenance set mode='off',version=version+1 where id='global'");
  expect((await store.commit(a,t.q.operationId,t.h)).ok).toBe(false);expect(await storeFresh(store,a,'enroll',0)).toMatchObject({generation:1});
 },local);
 it('after native restore an old source cannot be used; independently recommissioned admin sees historical state only until a fresh version is filed',async()=>{
  const {a,actor}=await seed(db,'restore');const {store}=controller(db,a.workspaceId,actor),orig=await storeFresh(store,a,'enroll',0),old=await issued(store,a,'rotate',1);
  await pinned(1);expect((await store.readStatus(a)).ok).toBe(false);
  await grant(db,a,actor);expect(unwrap(await store.readStatus(a))).toMatchObject({state:'requires-reenrollment',recordedEpoch:0,recoveryEpoch:1,versionId:null});
  expect(await store.commit(a,old.q.operationId,old.h)).toEqual({ok:false,code:'stale'});
  const next=await storeFresh(store,a,'enroll',1,1);expect(next).toMatchObject({generation:2,recordedEpoch:1});expect(next.versionId).not.toBe(orig.versionId);
  expect(unwrap(await store.readReceipt(a,orig.operationId))).toEqual(orig);
  expect(await db.query('select count(*)::int n from zenith_env_secrets.versions where workspace_id=$1',[names(a)[0]])).toEqual([{n:2}]);
 },local);
});
