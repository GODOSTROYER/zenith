/** Opt-in real PostgreSQL. Never takes a DB URL: the shared helper creates and attests a fresh
 * non-root, SCRAM-protected loopback-only cluster in a new temp directory and removes it. */
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {readFileSync} from "node:fs";
import {temporaryNativePostgres} from "../../scripts/ops/fixtures/beta-release-intake/temporary-postgres";
import {confirmAwsCustodyParity} from "@/lib/beta/aws-custody-parity";
import {seedManagedAssignmentFixture} from "./managed-aws-workload.fixture";

const bin=process.env.ZENITH_CUSTOMER_CUSTODY_FIXTURE_PG_BIN;
describe.skipIf(!bin)("customer/managed custody locks on separate PostgreSQL sockets",()=>{
  let fixture:Awaited<ReturnType<typeof temporaryNativePostgres>>;
  beforeAll(async()=>{
    fixture=await temporaryNativePostgres(bin!);
    await fixture.db.exec("create role anon;create role authenticated;create role service_role;");
    for(const file of ["0039_managed_aws_assignment.sql","0040_beta_customer_target_authority.sql"])
      await fixture.db.exec(readFileSync(new URL("../../supabase/migrations/"+file,import.meta.url),"utf8"));
    await fixture.db.query(`insert into zenith_beta_customer.profile values(true,1,'active','111111111111','444444444444','ap-south-1',
      clock_timestamp()-interval '1 hour',clock_timestamp()+interval '1 hour')`);
  },60000);
  afterAll(async()=>{await fixture?.cleanup();});
  it("cannot accept customer or managed custody while another actor is registering a conflicting formerly-empty profile",async()=>{
    const db=fixture.db, reader=await fixture.connect();
    const [{pid:writerPid}]=await db.query<{pid:number}>("select pg_backend_pid() as pid");
    const [{pid:readerPid}]=await reader.query<{pid:number}>("select pg_backend_pid() as pid");expect(readerPid).not.toBe(writerPid);
    expect(await db.tx(tx=>confirmAwsCustodyParity(tx,"customer-owned"))).toBe(true);
    const entered=Promise.withResolvers<void>(),release=Promise.withResolvers<void>();
    const write=db.tx(async tx=>{
      // Intentionally introduced by the operator fixture only. Its actual workload id is 222… vs the customer's 444….
      await seedManagedAssignmentFixture(tx); entered.resolve();await release.promise;
    });
    void write.catch(entered.reject);
    try{
      await entered.promise;
      await reader.tx(async tx=>{
        // No lock timeout that could look like our deliberate refusal: lacking NOWAIT would hit statement_timeout and fail this test.
        await tx.query("set local lock_timeout=0");await tx.query("set local statement_timeout='8s'");
        const lock=await tx.query<{count:number}>(`select count(*)::int as count from pg_catalog.pg_locks where pid=$1 and granted and
           relation='zenith_beta_managed.profile'::regclass and mode='RowExclusiveLock'`,[writerPid]);expect(lock[0].count).toBeGreaterThan(0);
        expect(await confirmAwsCustodyParity(tx,"customer-owned")).toBe(false); expect(await confirmAwsCustodyParity(tx,"zenith-managed")).toBe(false);
        // Reader sees its transaction still alive, while the uncommitted operator row is invisible. No earlier sharing lock leaked on refusal.
        expect(await tx.query<{n:number}>("select count(*)::int as n from zenith_beta_managed.profile")).toEqual([{n:0}]);
        expect(await tx.query<{n:number}>(`select count(*)::int as n from pg_catalog.pg_locks where pid=pg_backend_pid() and granted and
          relation='zenith_beta_customer.profile'::regclass and mode='ShareLock'`)).toEqual([{n:0}]);
      });
    }finally{release.resolve();await write;}
    await reader.tx(async tx=>{
      // Now that the insert is committed, the actual account disagreement independently prevents either acquisition.
      expect(await confirmAwsCustodyParity(tx,"customer-owned")).toBe(false);expect(await confirmAwsCustodyParity(tx,"zenith-managed")).toBe(false);
      expect(await tx.query<{n:number}>("select count(*)::int as n from zenith_beta_customer.assignment")).toEqual([{n:0}]);
      await tx.query("set local role authenticated");
      expect(await confirmAwsCustodyParity(tx,"customer-owned")).toBe(false);
      expect(await tx.query<{can_write:boolean}>(`select exists(select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on c.relnamespace=n.oid
        where n.nspname='zenith_beta_customer' and c.relname='assignment' and has_table_privilege(c.oid,'INSERT')) as can_write`)).toEqual([{can_write:false}]);
    });
  },30000);
});
