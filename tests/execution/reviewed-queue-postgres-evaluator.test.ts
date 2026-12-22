/** SQL row/transaction semantics in disposable embedded PostgreSQL; independent sessions are a separate run. */
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, afterAll, beforeEach, describe, expect, it } from "vitest";

const prefix = "zenith_queue_fixture.";
const token = "a".repeat(64);
const otherToken = "b".repeat(64);
const w = "fixture-w", p = "fixture-p", e = "fixture-env", other = "fixture-env-b";
type Receipt = { deploymentId: string; revisionId: string; outcome: string };
type Claim = { workspace_id:string; deployment_id:string; revision_id:string; review_token:string; operation_id:string;
  fence:number; owner_id:string; attempt_id:string; state:string };

let pg: PGlite, dir: string;
let schema: string;
async function rows<T=Record<string,unknown>>(sql:string, params:unknown[] = []) {return (await pg.query<T>(sql, params)).rows;}
async function scalar(sql:string, params:unknown[] = []) {return Object.values((await rows(sql, params))[0])[0];}
async function hold(env=e, t=token) {
  const input={workspaceId:w,projectId:p,environmentId:env,actorId:"fixture-a",reviewedToken:t,witness:{projectVersion:1,
    environmentVersion:1,connectionVersion:1,connectionId:"fixture-c",previousRevisionId:null,estimatedCostDeltaUsd:0}};
  const held=await scalar("select public.zenith_hold_reviewed_deployment($1::jsonb)",[JSON.stringify(input)]) as Receipt;
  expect(held.outcome).toBe("held");
  return held;
}
async function permit(h:Receipt,t=token) {
  await rows(`insert into ${prefix}permits values($1,$2,$3,$4)`,[w,h.deploymentId,h.revisionId,t]);
}
async function stage(h:Receipt, env=e,t=token, workspace=w) {
  return await scalar(`select ${prefix}stage($1,$2,$3,$4,$5,$6)`,[workspace,p,env,h.deploymentId,h.revisionId,t]);
}
async function queued(env=e,t=token) {
  const h=await hold(env,t); await permit(h,t); const op=await stage(h,env,t);
  expect(typeof op).toBe("string"); return {h,op};
}
const claims=(worker="worker-a",workspace=w)=>rows<Claim>(`select * from ${prefix}claim($1,$2)`,[workspace,worker]);
const begin=(c:Claim)=>scalar(`select ${prefix}begin_handoff($1,$2,$3,$4,$5)`,[c.workspace_id,c.operation_id,c.fence,c.owner_id,c.attempt_id]);
const reap=(c:Claim)=>scalar(`select ${prefix}reap_unsent($1,$2)`,[c.workspace_id,c.operation_id]);
const reconcile=(c:Claim)=>scalar(`select ${prefix}reconcile($1,$2)`,[c.workspace_id,c.operation_id]);
const age=(c:Claim)=>rows(`update ${prefix}jobs set lease_until=clock_timestamp()-interval '1s' where operation_id=$1`,[c.operation_id]);
const skipBackoff=(op:unknown)=>rows(`update ${prefix}jobs set available_at=clock_timestamp()-interval '1s' where operation_id=$1`,[op]);
const event=(c:Claim,run:string,phase:"start"|"finish",result:"accepted"|"succeeded"|"failed")=>
  rows(`insert into ${prefix}events values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [c.workspace_id,c.deployment_id,c.revision_id,c.review_token,c.operation_id,c.fence,c.owner_id,c.attempt_id,run,phase,result]);

beforeAll(async()=>{
  dir=await mkdtemp(join(tmpdir(),"zenith-local-pg-queue-"));
  const bootstrap=new PGlite(dir);
  try {await bootstrap.exec("create database reviewed_hold_fixture;");} finally {await bootstrap.close();}
  pg=new PGlite(dir,{database:"reviewed_hold_fixture"});
  await pg.exec("create role service_role nologin; create role anon nologin; create role authenticated nologin;");
  for(const file of ["0001_system_of_record.sql","0027_product_flush_atomic.sql","0032_reviewed_deployment_outbox.sql"]) {
    await pg.exec(await readFile(new URL(`../../supabase/migrations/${file}`,import.meta.url),"utf8"));
  }
  schema=await readFile(new URL("../../scripts/ops/fixtures/reviewed-queue/evaluator.sql",import.meta.url),"utf8");
  await expect(pg.exec(schema)).rejects.toThrow("Refusing to install");
  await pg.exec("rollback; set zenith.disposable_fixture='0123456789abcdef01234567';");
  await expect(pg.exec(schema)).rejects.toThrow("Refusing to install"); // marker alone is not opt-in
  await pg.exec("rollback; set zenith.local_queue_evaluator='explicit-opt-in';");
  await pg.exec(schema);
},60000);
afterAll(async()=>{try {await pg?.close();} finally {if(dir) await rm(dir,{recursive:true,force:true});}});

beforeEach(async()=>{
  // This PG instance has no URL and exists only inside the newly created fixture directory.
  await pg.exec(`truncate ${prefix}capacity,${prefix}jobs,${prefix}permits,${prefix}events;
    insert into ${prefix}capacity values(1,null);
    truncate public.workspaces,public.members,public.connections,public.projects,public.environments,public.revisions,
      public.revision_manifests,public.deployments,public.reviewed_deployment_outbox,public.workspace_versions cascade;
    insert into public.workspaces(id,workspace_id,slug,name) values('fixture-w','fixture-w','fixture','Fixture');
    insert into public.members(id,workspace_id,role,email,data) values('fixture-a','fixture-w','editor','fixture@example.test','{}');
    insert into public.connections(id,workspace_id,provider,status,data) values
      ('fixture-c','fixture-w','aws','healthy','{"platformConnectionId":"fixture-target"}');
    insert into public.projects(id,workspace_id,slug,name,data) values
      ('fixture-p','fixture-w','fixture','Fixture','{"workingManifest":{"version":1,"services":[],"resources":[],"routes":[],"bindings":[]}}');
    insert into public.environments(id,workspace_id,project_id,class,connection_id,data) values
      ('fixture-env','fixture-w','fixture-p','staging','fixture-c','{"managementMode":"zenith_managed","policies":{"approvalRequired":true}}'),
      ('fixture-env-b','fixture-w','fixture-p','staging','fixture-c','{"managementMode":"zenith_managed","policies":{"approvalRequired":true}}');`);
});

describe("local PostgreSQL reviewed queue evaluator",()=>{
  it("does not confer any database role access to the fixture",async()=>{
    for(const role of ["anon","authenticated","service_role"]) {
      expect(await scalar("select has_schema_privilege($1,'zenith_queue_fixture','USAGE')",[role])).toBe(false);
      expect(await scalar("select has_function_privilege($1,'zenith_queue_fixture.claim(text,text)','EXECUTE')",[role])).toBe(false);
    }
  });

  it("a real held receipt is not an execution permit; job identity includes the exact workspace, target and revision",async()=>{
    const h=await hold();
    expect(await stage(h)).toBeNull(); await permit(h);
    expect(await stage({...h,revisionId:"rvw-other"})).toBeNull();
    expect(await stage(h,other)).toBeNull();
    expect(await stage(h,e,otherToken)).toBeNull();
    expect(await stage(h,e,token,"different-workspace")).toBeNull();
    const ids=await Promise.all([stage(h),stage(h),stage(h)]);
    expect(typeof ids[0]).toBe("string"); expect(new Set(ids).size).toBe(1);
    expect(await scalar(`select count(*)::int from ${prefix}jobs`)).toBe(1);
  });

  it("rolls back both the job claim and the capacity reservation on an aborted transaction",async()=>{
    const {op}=await queued();
    await pg.exec("begin"); expect(await claims()).toMatchObject([{operation_id:op,fence:1}]); await pg.exec("rollback");
    expect(await scalar(`select held_by from ${prefix}capacity`)).toBeNull();
    expect(await claims("worker-b")).toMatchObject([{operation_id:op,fence:1,owner_id:"worker-b"}]);
  });

  it("reserves one global work unit and bounds expired unsent retries with a new per-attempt fence",async()=>{
    const {op}=await queued();
    expect(await claims(" ")).toEqual([]); expect(await claims("worker-a","other")).toEqual([]);
    const [first]=await claims(); expect(await claims("worker-b")).toEqual([]);
    expect(await reap(first)).toBe(false);
    await age(first); expect(await begin(first)).toBe(false);
    const before=await scalar("select clock_timestamp()::text");
    expect(await reap(first)).toBe(true);
    expect(await scalar(`select available_at >= $2::timestamptz+interval '1 second' from ${prefix}jobs where operation_id=$1`,[op,before])).toBe(true);
    // Deliberately keep this fixture in the future. A slow or suspended test
    // process must not turn a valid elapsed retry delay into a false failure.
    await rows(`update ${prefix}jobs set available_at='infinity' where operation_id=$1`,[op]);
    expect(await claims()).toEqual([]); await skipBackoff(op);
    const [second]=await claims(); expect(second).toMatchObject({operation_id:op,fence:2});
    expect(second.attempt_id).not.toBe(first.attempt_id);
    expect(await begin(first)).toBe(false); expect(await begin({...second,owner_id:"worker-b"})).toBe(false);
    expect(await begin({...second,attempt_id:first.attempt_id})).toBe(false);
    await age(second); expect(await reap(second)).toBe(true); await skipBackoff(op);
    const [third]=await claims(); await age(third); expect(await reap(third)).toBe(true);
    expect(await reconcile(third)).toBe("failed"); expect(await claims()).toEqual([]);
    expect(await scalar(`select held_by from ${prefix}capacity`)).toBeNull();
  });

  it.each([
    ["permit removal",`delete from ${prefix}permits`],
    ["membership revoked","update public.members set role='viewer'"],
    ["connection revoked","update public.connections set status='disconnected'"],
    ["target replaced","update public.connections set data='{\"platformConnectionId\":\"fixture-other\"}'::jsonb"],
    ["draft changed","update public.projects set version=version+1"],
    ["manifest changed without version bump","update public.projects set data=jsonb_set(data,'{workingManifest,services}', '[{}]')"],
    ["approval policy changed without version bump","update public.environments set data=jsonb_set(data,'{policies,approvalRequired}', 'false')"],
    ["cloud target changed without version bump","update public.environments set data=data || '{\"target\":{\"provider\":\"other\"}}'::jsonb"],
    ["environment changed","update public.environments set active_deployment_id=null"],
  ])("rechecks current authority before recording handoff: %s",async(_reason,mutation)=>{
    const {op}=await queued(); const [c]=await claims(); await pg.exec(mutation);
    expect(await begin(c)).toBe(false);
    await age(c); expect(await reap(c)).toBe(true); await skipBackoff(op);
    expect(await claims()).toEqual([]);
  });

  it("holds capacity across an ambiguous handoff; absent or terminal-only observations never start another attempt",async()=>{
    const {op}=await queued(); const [c]=await claims(); await queued(other,otherToken);
    expect(await begin({...c,workspace_id:"another"})).toBe(false); expect(await begin(c)).toBe(true);
    expect(await begin(c)).toBe(false); expect(await reap(c)).toBe(false);
    expect(await reconcile({...c,workspace_id:"another"})).toBeNull();
    await event(c,randomUUID(),"finish","succeeded");
    expect(await reconcile(c)).toBe("uncertain"); expect(await claims("another-worker")).toEqual([]);
    expect(await scalar(`select held_by from ${prefix}capacity`)).toBe(op);
    expect(await scalar("select bool_and(state='held') from public.reviewed_deployment_outbox")).toBe(true);
  });

  it.each(["deployment_id","revision_id","workspace_id","review_token","attempt_id","operation_id","owner_id","fence"] as const)(
    "rejects wrong %s worker observation",async(field)=>{
      await queued(); const [c]=await claims(); expect(await begin(c)).toBe(true);
      const bad={...c,[field]:field==="fence"?c.fence+1:(field==="attempt_id"||field==="operation_id")?randomUUID():"foreign"};
      const run=randomUUID(); await event(bad,run,"start","accepted"); await event(bad,run,"finish","succeeded");
      expect(await reconcile(c)).toBe("uncertain"); expect(await reap(c)).toBe(false); expect(await claims()).toEqual([]);
    });


  it("holds the single work slot across otherwise independent, permitted workspaces",async()=>{
    await queued(); const [first]=await claims();
    await pg.exec(`insert into public.workspaces(id,workspace_id,slug,name) values('other-w','other-w','other','Other');
      insert into public.members(id,workspace_id,role,email,data) values('other-a','other-w','editor','a@other.test','{}');
      insert into public.connections(id,workspace_id,provider,status,data) values
        ('other-c','other-w','aws','healthy','{"platformConnectionId":"other-target"}');
      insert into public.projects(id,workspace_id,slug,name,data) select 'other-p','other-w','other','Other',data from public.projects where id='fixture-p';
      insert into public.environments(id,workspace_id,project_id,class,connection_id,data)
        select 'other-e','other-w','other-p','staging','other-c',data from public.environments where id='fixture-env';`);
    const payload={workspaceId:"other-w",projectId:"other-p",environmentId:"other-e",actorId:"other-a",reviewedToken:token,
      witness:{projectVersion:1,environmentVersion:1,connectionVersion:1,connectionId:"other-c",previousRevisionId:null,estimatedCostDeltaUsd:0}};
    const h=await scalar("select public.zenith_hold_reviewed_deployment($1::jsonb)",[JSON.stringify(payload)]) as Receipt;
    expect(h.outcome).toBe("held");
    await rows(`insert into ${prefix}permits values($1,$2,$3,$4)`,["other-w",h.deploymentId,h.revisionId,token]);
    const next=await scalar(`select ${prefix}stage('other-w','other-p','other-e',$1,$2,$3)`,[h.deploymentId,h.revisionId,token]);
    expect(typeof next).toBe("string");
    expect(await claims("other-worker","other-w")).toEqual([]);
    expect(await reconcile({...first,workspace_id:"other-w"})).toBeNull();
    expect(await begin(first)).toBe(true); const run=randomUUID(); await event(first,run,"start","accepted"); await event(first,run,"finish","succeeded");
    expect(await reconcile(first)).toBe("succeeded");
    expect(await claims("other-worker","other-w")).toMatchObject([{workspace_id:"other-w",operation_id:next}]);
  });

  it("does not combine an accepted run and a different run's result or allow observation rewriting",async()=>{
    await queued(); const [c]=await claims(); await begin(c); await event(c,randomUUID(),"start","accepted");
    await event(c,randomUUID(),"finish","succeeded");
    expect(await reconcile(c)).toBe("running"); expect(await reap(c)).toBe(false); expect(await claims()).toEqual([]);
    await expect(pg.exec(`update ${prefix}events set result='failed' where phase='finish'`)).rejects.toThrow("append-only");
  });

  it.each(["succeeded","failed"] as const)("settles %s once from matching observations and only then releases capacity",async(outcome)=>{
    const {h,op}=await queued(); const [c]=await claims(); const next=await queued(other,otherToken);
    expect(await begin(c)).toBe(true); const run=randomUUID(); await event(c,run,"start","accepted");
    expect(await reconcile(c)).toBe("running"); expect(await claims()).toEqual([]);
    await event(c,run,"finish",outcome); expect(await reconcile(c)).toBe(outcome);
    expect(await reconcile(c)).toBe(outcome); expect(await stage(h)).toBe(op);
    expect(await claims("worker-b")).toMatchObject([{operation_id:next.op,fence:1}]);
    expect(await rows("select state from public.reviewed_deployment_outbox")).toEqual([{state:"held"},{state:"held"}]);
    expect(await rows("select status from public.deployments")).toEqual([{status:"planning"},{status:"planning"}]);
  });
});
