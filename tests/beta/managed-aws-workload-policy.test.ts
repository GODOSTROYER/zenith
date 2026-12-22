import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Sql } from "@/lib/controlplane/types";
import { checkedAssignment, readStoredManagedAwsAssignment, witnessOf } from "@/lib/beta/managed-aws/authority";
import { managedRuntimePlan } from "@/lib/beta/managed-aws/plan";
import { managedAwsReviewSummary, readManagedAwsModeWitness, reviewManagedAwsWorkload, type ManagedAwsReaders, type ManagedAwsPhase } from "@/lib/beta/managed-aws/workload";
import { managedNativeSnapshot } from "./managed-aws-native.fixture";
import { MANAGED_FIXTURE_SCOPE, managedWorkloadFixture, seedManagedAssignmentFixture } from "./managed-aws-workload.fixture";

const migration=readFileSync(resolve(process.cwd(),"supabase/migrations/0039_managed_aws_assignment.sql"),"utf8");
const base=MANAGED_FIXTURE_SCOPE;
let db:PGlite, sql:Pick<Sql,"query">, f:Awaited<ReturnType<typeof managedWorkloadFixture>>;
beforeAll(async()=>{
  db=new PGlite(); await db.exec("create role anon; create role authenticated; create role service_role;");
  sql={query:async <T>(text:string,args?:readonly unknown[]) => (await db.query<T>(text,args?[...args]:[])).rows };
  expect(await readStoredManagedAwsAssignment(sql,base)).toBeNull();
  await db.exec(migration);
  expect(await readStoredManagedAwsAssignment(sql,base)).toBeNull();
  await seedManagedAssignmentFixture(sql,base);
  f=await managedWorkloadFixture(sql,base);
},30000);
beforeEach(async()=>{f=await managedWorkloadFixture(sql,base);});
afterAll(async()=>{await db?.close();});
function run(phase:ManagedAwsPhase, change:Partial<ManagedAwsReaders>={}) {
  return reviewManagedAwsWorkload({key:f.key,readers:{...f.readers,...change},phase});
}

describe("independent operator authority in actual disposable SQL",()=>{
  it("empty before install/seed; populated read is narrow, scoped and always non-dispatching",async()=>{
    const found=await readStoredManagedAwsAssignment(sql,base);
    expect(found).toEqual({target:f.w.target,digest:f.w.digest,validUntil:f.w.validUntil,dispatchEnabled:false});
    expect(found).not.toHaveProperty("network");
    // The optional-function check must not abort an unrelated transaction when the caller has no private authority.
    await db.exec("begin;set local role authenticated");
    try { expect(await readStoredManagedAwsAssignment(sql,base)).toBeNull(); expect(await sql.query("select 1 as n")).toEqual([{n:1}]); }
    finally { await db.exec("rollback"); }
    expect(await readStoredManagedAwsAssignment(sql,{...base,workspaceId:"other"})).toBeNull();
    for(const role of ["anon","authenticated","service_role"]) {
      const [acl]=await sql.query<{schema:boolean;read:boolean;write:boolean;invoke:boolean}>(`select
        has_schema_privilege($1,'zenith_beta_managed','USAGE') as schema,
        has_table_privilege($1,'zenith_beta_managed.assignment','SELECT') as read,
        has_table_privilege($1,'zenith_beta_managed.profile','UPDATE') as write,
        has_function_privilege($1,'zenith_beta_managed.read_assignment(text,text,text)','EXECUTE') as invoke`,[role]);
      expect(acl).toEqual({schema:false,read:false,write:false,invoke:false});
    }
  });
  it("reapplies 0039 twice without resetting existing live/tombstoned generations, grants or object identities",async()=>{
    const active={...base,environmentId:"repeat-active"},revoked={...base,environmentId:"repeat-withdrawn"};
    // Keep intentionally provisioned operator-only test privileges and generations local to this test.
    await db.exec("begin");
    try {
      await seedManagedAssignmentFixture(sql,active); await seedManagedAssignmentFixture(sql,revoked);
      await sql.query("update zenith_beta_managed.profile set version=version+1");
      await sql.query("update zenith_beta_managed.assignment set version=version+1,profile_version=2 where environment_id=$1",[active.environmentId]);
      await sql.query("update zenith_beta_managed.assignment set version=version+1,status='revoked' where environment_id=$1",[revoked.environmentId]);
      await db.exec(`create role zenith_fixture_managed_reader nologin;
        grant usage on schema zenith_beta_managed to zenith_fixture_managed_reader;
        grant execute on function zenith_beta_managed.read_assignment(text,text,text) to zenith_fixture_managed_reader`);
      const witness=await readStoredManagedAwsAssignment(sql,active);
      expect(witness).toMatchObject({target:{bindingVersion:2},dispatchEnabled:false});
      expect(await readStoredManagedAwsAssignment(sql,revoked)).toBeNull();
      const readState=async()=>({
        objects:await sql.query(`select 'zenith_beta_managed'::regnamespace::oid::text as schema_oid,
          'zenith_beta_managed.profile'::regclass::oid::text as profile_oid,
          'zenith_beta_managed.assignment'::regclass::oid::text as assignment_oid,
          'zenith_beta_managed.read_assignment(text,text,text)'::regprocedure::oid::text as reader_oid,
          (select jsonb_agg(relrowsecurity order by relname) from pg_class where oid in (
            'zenith_beta_managed.profile'::regclass,'zenith_beta_managed.assignment'::regclass)) as rls`),
        profile:await sql.query("select to_jsonb(p) as data from zenith_beta_managed.profile p"),
        rows:await sql.query("select to_jsonb(a) as data from zenith_beta_managed.assignment a order by workspace_id,project_id,environment_id"),
        permissions:await sql.query(`select rolname,
          has_schema_privilege(oid,'zenith_beta_managed','USAGE') as schema_usage,
          has_function_privilege(oid,'zenith_beta_managed.read_assignment(text,text,text)','EXECUTE') as can_read_assignment,
          has_table_privilege(oid,'zenith_beta_managed.assignment','SELECT') as direct_read,
          has_table_privilege(oid,'zenith_beta_managed.assignment','UPDATE') as direct_write
          from pg_roles where rolname in ('anon','authenticated','service_role','zenith_fixture_managed_reader') order by rolname`),
      });
      const before=await readState();
      expect(before.objects[0]).toMatchObject({rls:[true,true]});
      expect(before.permissions).toEqual(["anon","authenticated","service_role","zenith_fixture_managed_reader"].map(rolname=>({
        rolname,schema_usage:rolname==="zenith_fixture_managed_reader",can_read_assignment:rolname==="zenith_fixture_managed_reader",
        direct_read:false,direct_write:false})));
      for(let i=0;i<2;i++){
        await db.exec(migration);
        expect(await readState()).toEqual(before);
        expect(await readStoredManagedAwsAssignment(sql,active)).toEqual(witness);
        expect(await readStoredManagedAwsAssignment(sql,revoked)).toBeNull();
      }
      await db.exec("savepoint deny_revival");
      await expect(sql.query("update zenith_beta_managed.assignment set version=version+1,status='active',profile_version=2 where environment_id=$1",[revoked.environmentId])).rejects.toThrow("Managed authority generation refused");
      await db.exec("rollback to savepoint deny_revival");
      await db.exec("set local role zenith_fixture_managed_reader");
      expect(await readStoredManagedAwsAssignment(sql,active)).toEqual(witness);
      expect(await readStoredManagedAwsAssignment(sql,revoked)).toBeNull();
    } finally { await db.exec("rollback"); }
  });
  it("separate even for same project and environment names; no cross-tenant ingress group or publish identity",async()=>{
    const scope={...base,workspaceId:"fixture-other"}; await seedManagedAssignmentFixture(sql,scope);
    const other=await managedWorkloadFixture(sql,scope);
    expect(other.a.network.appSg).not.toEqual(f.a.network.appSg);
    expect(other.build.repository).not.toEqual(f.build.repository);
    expect(other.build.publish.role).not.toEqual(f.build.publish.role);
    expect(await run("runtime-plan",{readOperatorAssignment:async()=>other.a})).toMatchObject({ok:false});
    expect(await run("runtime-plan",{readPublishedArtifact:async()=>other.pub})).toMatchObject({ok:false,reason:"artifact_unavailable"});
    expect(await run("runtime-plan",{readGrantedSecretVersions:async()=>other.grants})).toMatchObject({ok:false,reason:"secret_version_unavailable"});
  });
  it("rotates only via next generation, expires and permanently tombstones withdrawn scope",async()=>{
    const scope={...base,environmentId:"withdrawn-scope"}; await seedManagedAssignmentFixture(sql,scope);
    const before=await readStoredManagedAwsAssignment(sql,scope);
    const where=" where workspace_id=$1 and project_id=$2 and environment_id=$3", args=[scope.workspaceId,scope.projectId,scope.environmentId];
    await expect(sql.query("update zenith_beta_managed.assignment set version=5"+where,args)).rejects.toThrow();
    await sql.query("update zenith_beta_managed.assignment set version=2,valid_from=clock_timestamp()-interval '2 hours',valid_until=clock_timestamp()-interval '1 hour'"+where,args);
    expect(await readStoredManagedAwsAssignment(sql,scope)).toBeNull();
    await sql.query("update zenith_beta_managed.assignment set version=3,valid_from=clock_timestamp(),valid_until=clock_timestamp()+interval '1 hour'"+where,args);
    const later=await readStoredManagedAwsAssignment(sql,scope);
    expect(later?.target.bindingVersion).toBe(3); expect(later?.digest).not.toBe(before?.digest);
    await sql.query("update zenith_beta_managed.assignment set version=4,status='revoked'"+where,args);
    expect(await readStoredManagedAwsAssignment(sql,scope)).toBeNull();
    await expect(sql.query("update zenith_beta_managed.assignment set version=5,status='active'"+where,args)).rejects.toThrow();
    await expect(sql.query("delete from zenith_beta_managed.assignment"+where,args)).rejects.toThrow();
    await expect(db.exec("truncate zenith_beta_managed.assignment")).rejects.toThrow();
  });
  it("malformed, future/stale, ambiguous scope or aliased account/network authority never matches",()=>{
    for(const row of [null,[],{...f.a,credentials:"not-an-allowed-field"},{...f.a,operator:{...f.a.operator,managedWorkloadAccountId:f.a.operator.controlPlaneAccountId}},
      {...f.a,network:{...f.a.network,appSg:f.a.network.ingressSg}},{...f.a,validUntil:f.a.checkedAt},
      {...f.a,operator:{...f.a.operator,mirrorIpv4:"127.0.0.1"}},{...f.a,operator:{...f.a.operator,mirrorIpv4:"1.1.1.1"}},
      {...f.a,operator:{...f.a.operator,mirrorHost:"http://invalid.example/extra"}},
      {...f.a,checkedAt:new Date(f.now+7000).toISOString()},{...f.a,checkedAt:new Date(f.now-61000).toISOString()}]) {
      expect(checkedAssignment(row,base,f.now)).toBeNull();
    }
  });
});

describe("managed-only build, runtime and non-dispatching readback",()=>{
  it("binds staged mode to independently stored operator custody, never to the customer's connection",async()=>{
    const r=await readManagedAwsModeWitness(f.key,f.readers);
    expect(r).toMatchObject({ok:true,dispatchEnabled:false,witness:{target:{kind:"zenith-managed"},deploymentId:f.key.deploymentId,policyDigest:f.w.digest}});
    for(const target of [{...f.w.target,accountId:f.a.operator.controlPlaneAccountId},{...f.w.target,region:"us-west-2"},
      {...f.w.target,kind:"customer-owned",connectionId:"customer-saved"},{...f.w.target,bindingVersion:2},{...f.w.target,environmentId:"sibling"}])
      expect(await run("build-plan",{readPersistedReview:async()=>({...f.review,target})})).toMatchObject({ok:false,dispatchEnabled:false});
    expect(await run("build-plan",{readPersistedReview:async()=>({...f.review,origin:"legacy-kubernetes"})})).toMatchObject({ok:false,reason:"review_unavailable"});
  });
  it("emits an ephemeral isolated zero-credential build and separate scoped publisher; build path never reads runtime data",async()=>{
    const artifact=vi.fn(()=>Promise.reject(Error("should not read"))), grants=vi.fn(()=>Promise.reject(Error("should not read")));
    const r=await run("build-plan",{readPublishedArtifact:artifact,readGrantedSecretVersions:grants});
    expect(r).toMatchObject({ok:true,status:"desired-plan-only",dispatchEnabled:false,plan:{executor:{guestCredentials:[],hostMounts:[],privileged:false,sharedWritableCache:false,
      metadataAccess:"denied",boundary:"single-use-microvm",maxSeconds:900},handoff:{kind:"bounded-oci-layout"},publish:{role:f.build.publish.role}}});
    expect(artifact).not.toHaveBeenCalled();expect(grants).not.toHaveBeenCalled();
  });
  it("binds exact source authorization and reserves two tasks for a one-task rolling replacement",async()=>{
    for(const s of [null,{...f.sourceRecord,validUntil:f.at},{...f.sourceRecord,source:{...f.source,grantVersion:2}},
      {...f.sourceRecord,source:{...f.source,contextDigest:"a".repeat(64)}},{...f.sourceRecord,workspaceId:"other"}])
      expect(await run("build-plan",{readCurrentSource:async()=>s})).toMatchObject({ok:false,reason:"source_unavailable"});
    for(const c of [null,{...f.capacity,mode:"customer-owned"},{...f.capacity,state:"unknown"},{...f.capacity,validUntil:f.at},
      {...f.capacity,reserved:{...f.capacity.reserved,runtimeTasks:1}},{...f.capacity,reserved:{...f.capacity.reserved,upperCostMilliUsd:0}}])
      expect(await run("build-plan",{readCapacityReservation:async()=>c})).toMatchObject({ok:false,reason:"capacity_unavailable"});
  });
  it("ECS runtime compiles versioned secret, scoped repo/execution role, no app role, private network, fixed sizes",async()=>{
    const r=await run("runtime-plan");
    expect(r).toMatchObject({ok:true,dispatchEnabled:false,plan:{taskDefinition:{networkMode:"awsvpc",cpu:"256",memory:"512",volumes:[],
      containerDefinitions:[{user:"10001:10001",readonlyRootFilesystem:true,privileged:false,environment:[],mountPoints:[],image:f.pub.imageRepository+"@"+f.pub.imageDigest,
        secrets:[{name:"DATABASE_URL",valueFrom:f.grants.secrets[0].arn+":::"+f.grants.secrets[0].version}]}]},
      serviceTemplate:{launchType:"FARGATE",desiredCount:1,enableExecuteCommand:false,networkConfiguration:{awsvpcConfiguration:{assignPublicIp:"DISABLED"}}},
      registry:{imageTagMutability:"IMMUTABLE",lifecycleExpiration:"none"},identities:{taskRole:null},bounds:{taskSlots:2}}});
    expect(managedAwsReviewSummary(r)).toEqual({ok:true,status:"desired-plan-only",phase:"runtime-plan",dispatchEnabled:false});
    expect(r).not.toHaveProperty("plan.taskDefinition.taskRoleArn");expect(JSON.stringify(r)).not.toContain("0.0.0.0/0");
  });
  it("denies wrong/unsigned-like publication and higher privilege, unversioned or foreign runtime secrets",async()=>{
    for(const pub of [null,{...f.pub,imageDigest:"latest"},{...f.pub,imageRepository:f.pub.imageRepository+"/other"},
      {...f.pub,sourceCommit:"a".repeat(40)},{...f.pub,publisherRole:"ambient-role"},{...f.pub,leaseGeneration:2}])
      expect(await run("runtime-plan",{readPublishedArtifact:async()=>pub})).toMatchObject({ok:false,reason:"artifact_unavailable"});
    for(const grants of [null,{...f.grants,secrets:[]},{...f.grants,secrets:[{...f.grants.secrets[0],version:"later"}]},
      {...f.grants,secrets:[{...f.grants.secrets[0],arn:f.grants.secrets[0].arn.replace("222222222222","333333333333")}]},
      {...f.grants,secrets:[{...f.grants.secrets[0],value:"a value that must never be echoed"}]}]){
      const result=await run("runtime-plan",{readGrantedSecretVersions:async()=>grants});
      expect(result).toEqual({ok:false,reason:"secret_version_unavailable",dispatchEnabled:false});
    }
  });
  it("never treats a compiled plan (even its perfect echo) as native ECS/ECR readback",async()=>{
    const p=managedRuntimePlan(f.a,f.build,f.pub.imageDigest,8080,f.grants.secrets);
    const r=await run("runtime-readback",{readIndependentObservation:async()=>({...f.key,job:f.build.job,policyDigest:f.w.digest,readAt:f.at,validUntil:f.until,
      source:"aws-workload-inspector",projection:p,registeredTaskDefinitionArn:"fixture",serviceTaskDefinitionArn:"fixture"})});
    expect(r).toEqual({ok:false,reason:"readback_unconfirmed",dispatchEnabled:false});
    expect(await run("build-readback")).toMatchObject({ok:false,reason:"readback_unconfirmed"});
  });
  it("clock expiry during awaited secret verification refuses, even if current on entry",async()=>{
    let t=f.now;
    const r=await reviewManagedAwsWorkload({key:f.key,phase:"runtime-plan",now:()=>t,readers:{...f.readers,readOperatorAssignment:async()=>f.a,readGrantedSecretVersions:async()=>{
      t=Date.parse(f.until)+1;return f.grants;
    }}});
    expect(r).toMatchObject({ok:false,dispatchEnabled:false});
  });
  it("matches independent bounded ECS + ECR + effective-identity + network records, but cannot enable dispatch",async()=>{
    const observation=managedNativeSnapshot(f);
    expect(await run("runtime-readback",{readIndependentObservation:async()=>observation}))
      .toMatchObject({ok:true,status:"recorded-projection-matched",dispatchEnabled:false});
    const stale={...observation,serviceTaskDefinitionArn:observation.registeredTaskDefinitionArn.replace(/:17$/,":16")};
    expect(await run("runtime-readback",{readIndependentObservation:async()=>stale})).toMatchObject({ok:false,reason:"readback_unconfirmed"});
  });
  it.each(["privilege","root","mutable","public","egress","identity","wrong-repository","sidecar","extra-endpoint","wrong-version","service-generation","duplicate-record","foreign-tenant-role","registry-expiry","actual-image","task-still-starting","different-cluster","partial-rollout"] as const)
    ("refuses differing native %s without exposing the record", async field=>{
      const observation=managedNativeSnapshot(f),v=observation.projection;
      const task=v.taskDefinitions[0].containerDefinitions[0],service=v.services[0];
      switch(field) {
        case "privilege":task.privileged=true;break;
        case "root":task.user="0";break;
        case "mutable":v.repositories[0].imageTagMutability="MUTABLE";break;
        case "public":service.networkConfiguration.awsvpcConfiguration.assignPublicIp="ENABLED";break;
        case "egress":v.securityGroupRules.push({GroupId:f.a.network.appSg,IsEgress:true,IpProtocol:"tcp",FromPort:443,ToPort:443,PrefixListId:"unapproved-prefix"});break;
        case "identity":v.identityBoundary.executionStatements[3].resources=["*"];break;
        case "wrong-repository":v.images[0].repositoryName="other-tenant/web";break;
        case "sidecar":v.taskDefinitions[0].containerDefinitions.push({...task,name:"unreviewed"});break;
        case "extra-endpoint":v.networkBoundary.requiredPrivateEndpoints.push("other");break;
        case "wrong-version":task.secrets[0].valueFrom=f.grants.secrets[0].arn;break;
        case "service-generation":service.taskDefinition=service.taskDefinition.replace(/:17$/,":15");break;
        case "duplicate-record":v.services.push(service);break;
        case "foreign-tenant-role":v.identityBoundary.registryPublisher="other-tenant";break;
        case "registry-expiry":v.retentionBoundary.lifecycleExpiration="after-30";break;
        case "actual-image":v.tasks[0].containers[0].imageDigest="sha256:"+"a".repeat(64);break;
        case "task-still-starting":v.tasks[0].lastStatus="PENDING";break;
        case "different-cluster":v.tasks[0].clusterArn="other-customer-cluster";break;
        case "partial-rollout":service.deployments[0].rolloutState="IN_PROGRESS";break;
      }
      expect(await run("runtime-readback",{readIndependentObservation:async()=>observation}))
        .toEqual({ok:false,reason:"readback_unconfirmed",dispatchEnabled:false});
    });
  it("withdraws late stale/rebound intake or source grant before returning any plan",async()=>{
    let count=0;
    expect(await run("runtime-plan",{readCapacityReservation:async()=>++count===1?f.capacity:{...f.capacity,leaseGeneration:4}}))
      .toMatchObject({ok:false,reason:"capacity_unavailable"});
    count=0;
    expect(await run("runtime-plan",{readCurrentSource:async()=>++count===1?f.sourceRecord:null}))
      .toMatchObject({ok:false,reason:"source_unavailable"});
    count=0;
    expect(await run("runtime-plan",{readOperatorAssignment:async()=>++count===1?f.a:{...f.a,bindingVersion:2}}))
      .toMatchObject({ok:false,reason:"target_changed"});
    count=0;
    expect(await run("runtime-plan",{readPublishedArtifact:async()=>++count===1?f.pub:{...f.pub,imageDigest:"sha256:"+"8".repeat(64)}}))
      .toMatchObject({ok:false,reason:"artifact_unavailable"});
    count=0;
    expect(await run("runtime-plan",{readGrantedSecretVersions:async()=>++count===1?f.grants:null}))
      .toMatchObject({ok:false,reason:"secret_version_unavailable"});
  });
  it("a new profile generation without explicit reassignment refuses all old assignments",async()=>{
    await expect(sql.query("update zenith_beta_managed.profile set version=2,workload_account='555555555555'")).rejects.toThrow();
    await expect(sql.query("update zenith_beta_managed.profile set version=2,shared_endpoint_sg='sg-bbbbbbbbbbbbbbbbb'")).rejects.toThrow();
    await sql.query("update zenith_beta_managed.profile set version=2");
    expect(await readStoredManagedAwsAssignment(sql,base)).toBeNull();
    expect(await run("build-plan")).toMatchObject({ok:false,reason:"managed_assignment_unavailable"});
    expect(witnessOf(f.a).dispatchEnabled).toBe(false);
  });
});
