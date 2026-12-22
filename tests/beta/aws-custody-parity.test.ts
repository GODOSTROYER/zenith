/** Both actual empty migrations, no provider clients or hosted DB. */
import {describe,expect,it,beforeAll,afterAll,beforeEach,afterEach} from "vitest";
import {PGlite} from "@electric-sql/pglite";
import {readFileSync} from "node:fs";
import {confirmAwsCustodyParity} from "@/lib/beta/aws-custody-parity";
import type {Sql} from "@/lib/controlplane/types";
import {seedManagedAssignmentFixture} from "./managed-aws-workload.fixture";

let db:PGlite;
const sql:Pick<Sql,"query">={query:async<T>(s:string,v:readonly unknown[]=[])=> (await db.query<T>(s,[...v])).rows};
beforeAll(async()=>{
  db=new PGlite();await db.exec("create role anon;create role authenticated;create role service_role;");
  for(const file of ["0039_managed_aws_assignment.sql","0040_beta_customer_target_authority.sql"])
    await db.exec(readFileSync(new URL("../../supabase/migrations/"+file,import.meta.url),"utf8"));
},60000);
afterAll(async()=>{await db?.close();});
beforeEach(async()=>{await db.exec("begin");});
afterEach(async()=>{await db.exec("rollback");});
const both=async()=>[await confirmAwsCustodyParity(sql,"customer-owned"),await confirmAwsCustodyParity(sql,"zenith-managed")];
const customer=(control="111111111111",managed="222222222222")=>sql.query(`insert into zenith_beta_customer.profile values(true,1,'active',$1,$2,'ap-south-1',now()-interval '1 hour',now()+interval '1 hour')`,[control,managed]);

describe("mode custody before any held target read",()=>{
  it("an empty or uninstalled authority never enables either mode",async()=>{
    expect(await both()).toEqual([false,false]);
    await customer();await db.exec("alter schema zenith_beta_managed rename to not_installed");expect(await both()).toEqual([false,false]);
  });
  it("supports an independently configured customer-only pilot while locking both profiles, including the empty one",async()=>{
    await customer();expect(await both()).toEqual([true,false]);
    // This session holds the engine's relation-level locks; a second PostgreSQL writer cannot insert a conflicting profile.
    expect(await sql.query<{relation:string}>(`select rel.relname as relation from pg_catalog.pg_locks l join pg_catalog.pg_class rel on l.relation=rel.oid
      join pg_catalog.pg_namespace n on rel.relnamespace=n.oid where l.pid=pg_backend_pid() and l.granted and l.mode='ShareLock' and
        n.nspname in ('zenith_beta_customer','zenith_beta_managed') and rel.relname='profile'`)).toHaveLength(2);
  });
  it("supports independently configured managed-only and then both as a prerequisite, not a release grant",async()=>{
    await seedManagedAssignmentFixture(sql);expect(await both()).toEqual([false,true]);await customer();expect(await both()).toEqual([true,true]);
    const v=await sql.query<{value:unknown}>("select zenith_beta_customer.custody_parity('zenith-managed') as value");expect(v).toEqual([{value:true}]);
  });
  it.each(["control","workload","swapped"] as const)("holds both methods when %s reserves different accounts",async what=>{
    await seedManagedAssignmentFixture(sql);await customer(what==="control"?"444444444444":what==="swapped"?"222222222222":"111111111111",
      what==="workload"?"444444444444":what==="swapped"?"111111111111":"222222222222");
    expect(await both()).toEqual([false,false]);
    await sql.query("update zenith_beta_customer.profile set version=2,status='revoked'");expect(await both()).toEqual([false,false]);
  });
  it("a matching inactive counterpart remains reserved but cannot be selected",async()=>{
    await seedManagedAssignmentFixture(sql);await customer();await sql.query("update zenith_beta_customer.profile set version=2,valid_until=now()-interval '1 second'");
    expect(await both()).toEqual([false,true]);
  });
  it("does not inspect names for tenants or the product service role, or grant table lock privileges",async()=>{
    await customer();await seedManagedAssignmentFixture(sql);
    for(const role of ["anon","authenticated","service_role"]){await db.exec("set local role "+role);try{expect(await both()).toEqual([false,false]);}
      finally{await db.exec("reset role");}}
  });
  it("a repeatable snapshot cannot treat an absent counterpart as a current row",async()=>{
    await db.exec("set transaction isolation level repeatable read");
    expect(await confirmAwsCustodyParity(sql,"customer-owned")).toBe(false);
  });
});
