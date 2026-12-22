/** Real independent SQL connections to a newly initialized, disposable PG cluster on loopback.
 * No ambient URL, private vault key, real customer value, provider or remote service is ever used. */
import {afterAll,beforeAll,describe,expect,it} from 'vitest';
import {randomUUID} from 'node:crypto';
import {temporaryNativePostgres} from '../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres';
import {controller,issued,prepared,seed,setup,storeFresh,unwrap} from './fixture';
const pg=process.env.ZENITH_PHASE_C_TEST_PG_BIN,t=75000;
describe.skipIf(!pg)('0047 actual PG, competing native sessions, exact atomic scope',()=>{
 let cluster:Awaited<ReturnType<typeof temporaryNativePostgres>>,peer:Awaited<ReturnType<typeof cluster.connect>>;
 beforeAll(async()=>{cluster=await temporaryNativePostgres(pg!);await setup(cluster.db);peer=await cluster.connect();},t);
 afterAll(async()=>{await cluster?.cleanup();});
 it('serializes first enrollment and rotation CAS under real concurrent writers; unrelated environment remains writable with independent generation',async()=>{
  const db=cluster.db,{a,b,actor}=await seed(db,'race'),one=controller(db,a.workspaceId,actor).store,two=controller(peer,a.workspaceId,actor).store;
  const same={operationId:randomUUID(),action:'enroll',expectedGeneration:0,recoveryEpoch:0};
  const [p1,p2]=await Promise.all([one.prepare(a,same),two.prepare(a,same)]);expect(p1.ok).toBe(true);expect(p2).toEqual(p1);
  const [aa,ab,sibling]=await Promise.all([issued(one,a,'enroll',0),issued(two,a,'enroll',0),issued(two,b,'enroll',0)]);
  const values=await Promise.all([one.commit(a,aa.q.operationId,aa.h),two.commit(a,ab.q.operationId,ab.h),two.commit(b,sibling.q.operationId,sibling.h)]);
  expect(values.slice(0,2).filter(x=>x.ok)).toHaveLength(1);expect(values[2]).toMatchObject({ok:true,value:{generation:1}});
  const bBefore=unwrap(await two.readStatus(b));
  const [r1,r2]=await Promise.all([issued(one,a,'rotate',1),issued(two,a,'rotate',1)]);
  const results=await Promise.all([one.commit(a,r1.q.operationId,r1.h),two.commit(a,r2.q.operationId,r2.h)]);
  expect(results.filter(x=>x.ok)).toHaveLength(1);expect(unwrap(await two.readStatus(a)).generation).toBe(2);
  expect(unwrap(await two.readStatus(b))).toEqual(bBefore);
  expect(await db.query('select generation from zenith_env_secrets.versions where workspace_id=$1 and environment_id=$2 order by generation',[a.workspaceId,a.environmentId])).toEqual([{generation:1},{generation:2}]);
  expect(await db.query('select count(*)::integer n from zenith_env_secrets.receipts where workspace_id=$1',[a.workspaceId])).toEqual([{n:3}]);
 },t);
 it('recovers real committed record after transport drops COMMIT acknowledgement; duplicate material never counts as a new successful enrollment',async()=>{
  const db=cluster.db,{a,b,actor}=await seed(db,'lostack');
  let op:string|undefined;
  // Once PG has *actually committed* the immutable receipt, emulate loss of the scoped
  // confirmation read. No driver wrapper, transaction/SQL substitution or fake ACK.
  const first=controller(db,a.workspaceId,actor,async()=>{
   if(!op)return;
   const records=await peer.query('select 1 from zenith_env_secrets.receipts where workspace_id=$1 and operation_id=$2::uuid',[a.workspaceId,op]);
   if(records.length)throw Error('Local acknowledgement transport unavailable after DB commit');
  }).store,follow=controller(peer,a.workspaceId,actor).store;
  const t=await issued(first,a,'enroll',0);op=t.q.operationId;expect(await first.commit(a,t.q.operationId,t.h)).toEqual({ok:false,code:'not_confirmed'});op=undefined;
  const found=unwrap(await follow.readReceipt(a,t.q.operationId));expect(found).toMatchObject({operationId:t.q.operationId,state:'stored',generation:1});
  expect(unwrap(await follow.prepare(a,t.q))).toEqual({kind:'recorded',receipt:found});expect(unwrap(await follow.readReceipt(b,t.q.operationId))).toBeNull();
  expect((await first.commit(a,t.q.operationId,t.h)).ok).toBe(false);expect(unwrap(await follow.commit(a,t.q.operationId))).toEqual(found);
  expect(await db.query('select count(*)::integer n from zenith_env_secrets.versions where workspace_id=$1',[a.workspaceId])).toEqual([{n:1}]);
 },t);
 it('enforces true DB deadline and protects a metadata-only read/retire without any provider activity',async()=>{
  const db=cluster.db,{a,actor}=await seed(db,'deadline');const {state,store}=controller(db,a.workspaceId,actor);
  state.deadline=Date.now()+1400;const t=await issued(store,a,'enroll',0);
  const q=t.q,deadline=state.deadline;delete state.deadline;
  await new Promise(r=>setTimeout(r,Math.max(0,deadline-Date.now()+25)));
  expect(await store.commit(a,q.operationId,t.h)).toEqual({ok:false,code:'stale'});
  expect(unwrap(await store.readReceipt(a,q.operationId))).toBeNull();
  await storeFresh(store,a,'enroll',0);const retire=await prepared(store,a,'retire',1);
  expect(unwrap(await store.commit(a,retire.q.operationId))).toMatchObject({state:'retired',versionId:null,generation:2});
  expect(await db.query("select count(*)::integer n from platform.operations")).toEqual([{n:0}]);
 },t);
});
