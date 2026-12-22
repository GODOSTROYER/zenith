/**
 * Synthetic bridge between two independently shipped boundaries, NOT a hosted
 * browser→worker E2E: the file-backed product HTTP test hands its exact stored
 * project, environment and connection (shipping row encoder) to local product
 * tables; GitHub receipts remain in the SAME local SQL
 * DB throughout. No HTTP intake or live dispatch is assumed or constructed.
 */
import {ownedFixturePgEndpoint} from "../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {expect} from "vitest";
import {migratePlatformDb,openPlatformDb,type PlatformDbHandle} from "@/lib/controlplane/db";
import type {AwsBetaScope} from "@/lib/beta/aws-target";
import type {Project,Environment,CloudConnection} from "@/lib/domain/types";
import {toRow} from "@/lib/db/postgres-store";
import {readCustomerReleaseWitness} from "@/lib/beta/customer-release-witness";
import {readStoredManagedAwsAssignment} from "@/lib/beta/managed-aws/authority";
import {readHeldManagedAwsCapacity} from "@/lib/beta/managed-aws/ledger-capacity";
import {reviewManagedAwsDestination,selectManagedAwsDestination,reviewReleaseIntake,reserveReleaseIntake,claimReleaseIntake,settleHeldReleaseIntake,cancelReleaseIntake,reconcileHeldReleaseIntake,type WorkerLease} from "@/lib/beta/release-intake";
import {localRehearsalAppender} from "@/lib/server/beta-release-observation";
import {Witness,readObservationSnapshot,type ReleaseTuple,type ReleaseWitness} from "@/lib/beta/release-evidence/contract";
import {recordReleaseRehearsal} from "@/lib/beta/release-evidence/rehearsal";
import {seedManagedAssignmentFixture} from "../managed-aws-workload.fixture";
import {seedSyntheticCustomerReview} from "../../_support/customer-release-fixtures";

export type Group={kind:"customer-owned"|"zenith-managed";w:string;p:string;e:string;actor:string;viewer:string;c:string};
const region="ap-south-1";
const scope=(l:Group):AwsBetaScope=>({workspaceId:l.w,projectId:l.p,environmentId:l.e});
const subject=(l:Group)=>({workspaceId:l.w,actorId:l.actor});
const file=(n:string)=>readFile(join(process.cwd(),"supabase","migrations",n),"utf8");
export async function localGateDb() {
  // No connection string from the caller or environment, and no on-disk DB.
  const sql=await openPlatformDb({kind:"pglite",migrate:false});
  try { await migrateReleaseFixture(sql); return sql; } catch(e){await sql.close();throw e;}
}
const checkLocal=(s:PlatformDbHandle)=>{if(!((s.kind==="pglite"&&s.identity==="pglite://:memory:")||ownedFixturePgEndpoint(s)))throw Error("An owned disposable local SQL fixture is required");};
export async function migrateReleaseFixture(sql:PlatformDbHandle){
    checkLocal(sql);
    await sql.exec("create role anon nologin;create role authenticated nologin;create role service_role nologin bypassrls;create role supabase_auth_admin nologin;");
    await migratePlatformDb(sql); // canonical v69, including source receipt RLS & ACL
    for(const migration of ["0001_system_of_record.sql","0032_reviewed_deployment_outbox.sql",
      "0034_cancel_reviewed_hold.sql","0035_held_manifest_preflight.sql","0036_beta_release_intake.sql",
      "0038_beta_release_observations.sql","0039_managed_aws_assignment.sql","0040_beta_customer_target_authority.sql"]){
      await sql.exec(await file(migration));
    }
}
export type NativeFixtureGroups=ReadonlyArray<{l:Group;project:Project;environment:Environment;connection:CloudConnection}>;
export async function mirrorStagedProjects(sql:PlatformDbHandle,groups:NativeFixtureGroups) {
  checkLocal(sql);
  for(const {l,project,environment,connection} of groups){
    await sql.query("insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,'Portfolio beta fixture')",[l.w]);
    for(const [id,role] of [[l.actor,"admin"],[l.viewer,"viewer"]])await sql.query("insert into public.members(id,workspace_id,role,email) values($1,$2,$3,$4)",[id,l.w,role,id+"@fixture.invalid"]);
    // Use the shipping bulk-import encoder. In particular do not synthesize a
    // NULL connection, fully_managed, target or AWS region for the new project.
    const p=toRow("projects",project,l.w),e=toRow("environments",environment,l.w),c=toRow("connections",connection,l.w);
    await sql.query("insert into public.projects(id,workspace_id,slug,name,data,created_at) values($1,$2,$3,$4,$5::text::jsonb,$6)",[p.id,p.workspace_id,p.slug,p.name,JSON.stringify(p.data),p.created_at]);
    await sql.query("insert into public.connections(id,workspace_id,provider,status,data,created_at) values($1,$2,$3,$4,$5::text::jsonb,$6)",[c.id,c.workspace_id,c.provider,c.status,JSON.stringify(c.data),c.created_at]);
    await sql.query("insert into public.environments(id,workspace_id,project_id,class,connection_id,data,created_at,deployed_revision_id,active_deployment_id) values($1,$2,$3,$4,$5,$6::text::jsonb,$7,$8,$9)",
      [e.id,e.workspace_id,e.project_id,e.class,e.connection_id,JSON.stringify(e.data),e.created_at,e.deployed_revision_id,e.active_deployment_id]);
    expect(await reviewReleaseIntake(sql,subject(l),scope(l))).toMatchObject({ok:false,code:"policy_unavailable",dispatchEnabled:false});
  }
 }
export async function seedNativeTwoModeGate(sql:PlatformDbHandle,groups:NativeFixtureGroups) {
  await mirrorStagedProjects(sql,groups);
  await sql.query("insert into public.beta_release_limits(dimension,key,version,enabled,build_slots,runtime_tasks,exposure_milli_usd,per_release_milli_usd,valid_until) values('global','all',1,true,2,4,4000,2000,clock_timestamp()+interval '1 hour')");
  for(const {l} of groups){
    await sql.query("insert into public.beta_release_limits(dimension,key,version,enabled,build_slots,runtime_tasks,exposure_milli_usd,per_release_milli_usd,valid_until) values('workspace',$1,1,true,1,2,2000,2000,clock_timestamp()+interval '1 hour')",[l.w]);
    // A verified saved source is necessary, not sufficient for an AWS reservation.
    expect(await reviewReleaseIntake(sql,subject(l),scope(l))).toMatchObject({ok:false,code:"target_unavailable",dispatchEnabled:false});
    if(l.kind==="customer-owned")await seedSyntheticCustomerReview(sql,{scope:scope(l),productId:l.c,nativeId:"native-"+l.c,region,accountId:"333333333333",controlAccount:"444444444444",managedAccount:"222222222222"});
    else {
      await seedManagedAssignmentFixture(sql,scope(l));
      // Existing operator assignments in both modes survive normal migration replay.
      const counts=()=>sql.query("select (select count(*)::int from zenith_beta_managed.assignment) managed,(select count(*)::int from zenith_beta_customer.assignment) customer");
      expect(await counts()).toEqual([{managed:1,customer:1}]);
      await sql.exec(await file("0039_managed_aws_assignment.sql"));await sql.exec(await file("0040_beta_customer_target_authority.sql"));
      expect(await counts()).toEqual([{managed:1,customer:1}]);
      const customer=groups.find(g=>g.l.kind==="customer-owned")!.l;
      // Deliberately inconsistent synthetic custody: neither code path can choose
      // a cloud account. Only a local DB owner, not the UI, changes this test input.
      expect(await sql.tx(tx=>readCustomerReleaseWitness(tx,scope(customer)))).toMatchObject({target:{kind:"customer-owned"}});
      expect(await sql.tx(tx=>readStoredManagedAwsAssignment(tx,scope(l)))).toMatchObject({target:{kind:"zenith-managed"}});
      expect(await reviewReleaseIntake(sql,subject(customer),scope(customer))).toMatchObject({ok:false,code:"target_unavailable"});
      expect(await reviewManagedAwsDestination(sql,subject(l),scope(l))).toMatchObject({ok:false,code:"target_unavailable"});
      // The Managed substrate is immutable. Align the intentionally inconsistent
      // customer profile using new committed generations, never bypass its guards.
      await sql.tx(async tx=>{
        await tx.query("update zenith_beta_customer.profile set version=version+1,control_account='111111111111' where singleton and version=1");
        await tx.query("update zenith_beta_customer.assignment set version=version+1,profile_version=2 where workspace_id=$1 and project_id=$2 and environment_id=$3 and profile_version=1",[customer.w,customer.p,customer.e]);
      });
      expect(await reviewReleaseIntake(sql,subject(customer),scope(customer))).toMatchObject({ok:true,mode:"customer-owned",dispatchEnabled:false});
      const connection=()=>sql.query("select id,workspace_id,provider,status,version,data from public.connections where id=$1 and workspace_id=$2",[l.c,l.w]);
      const base=await connection();
      expect(base).toMatchObject([{id:l.c,provider:"sandbox",status:"healthy",version:1,data:{region:"local",grantedPermissions:["No cloud access — the sandbox runs inside Zenith and simulates deployments."]}}]);
      const env=()=>sql.query("select id,class,connection_id,data->>'region' region,data->>'managementMode' mode,deployed_revision_id,active_deployment_id from public.environments where workspace_id=$1 and project_id=$2 and id=$3",[l.w,l.p,l.e]);
      const pristine={id:l.e,class:"sandbox",connection_id:l.c,region:"local",mode:null,deployed_revision_id:null,active_deployment_id:null};
      expect(await env()).toEqual([pristine]);
      // Even with matching custody the project may not be silently repurposed.
      expect(await reviewReleaseIntake(sql,subject(l),scope(l))).toMatchObject({ok:false,code:"target_unavailable"});
      expect(await reviewManagedAwsDestination(sql,{workspaceId:l.w,actorId:l.viewer},scope(l))).toMatchObject({ok:false,code:"denied"});
      const pick=await reviewManagedAwsDestination(sql,subject(l),scope(l));
      if(!pick.ok)throw Error("Expected exact synthetic managed destination: "+pick.code);
      expect(pick).toMatchObject({state:"available",previousDestination:"local-sandbox",previousRegion:"local",region,dispatchEnabled:false});
      // Reviewing has made no change; neither a different environment nor a
      // changed original connection can commit the previous choice.
      expect(await env()).toEqual([pristine]);
      expect(await selectManagedAwsDestination(sql,subject(l),{...scope(l),environmentId:customer.e,choiceDigest:pick.choiceDigest})).toMatchObject({ok:false,code:"denied"});
      await sql.query("update public.connections set version=version+1 where workspace_id=$1 and id=$2",[l.w,l.c]);
      expect(await selectManagedAwsDestination(sql,subject(l),{...scope(l),choiceDigest:pick.choiceDigest})).toMatchObject({ok:false,code:"review_changed"});
      expect(await env()).toEqual([pristine]);
      const fresh=await reviewManagedAwsDestination(sql,subject(l),scope(l));if(!fresh.ok)throw Error("Missing fresh explicit choice: "+fresh.code);
      expect(fresh.choiceDigest).not.toBe(pick.choiceDigest);
      const before=await connection();
      expect(await selectManagedAwsDestination(sql,subject(l),{...scope(l),choiceDigest:fresh.choiceDigest})).toMatchObject({ok:true,state:"selected",dispatchEnabled:false,mode:"zenith-managed",previousDestination:"local-sandbox",previousRegion:"local",region});
      expect(await env()).toEqual([{...pristine,connection_id:null,region,mode:"fully_managed"}]);
      expect(await connection()).toEqual(before); // shared free local connection is untouched
      expect(await sql.query("select count(*)::int n from public.beta_release_intake")).toEqual([{n:0}]);
      expect(await sql.query("select count(*)::int n from public.deployments")).toEqual([{n:0}]);

    }
  }
}
async function release(sql:PlatformDbHandle,l:Group){
  const sc=scope(l),s=subject(l);
  const reviewed=await reviewReleaseIntake(sql,s,sc);
  expect(reviewed).toMatchObject({ok:true,mode:l.kind,dispatchEnabled:false,reserved:{buildSlots:1,runtimeTasks:2,upperCostMilliUsd:2000}});
  if(!reviewed.ok)throw Error("Fixture review did not pass: "+reviewed.code);
  const selected={...sc,reviewDigest:reviewed.reviewDigest,expectedMode:l.kind};
  const other=l.kind==="customer-owned"?"zenith-managed" as const:"customer-owned" as const;
  expect(await reserveReleaseIntake(sql,s,{...selected,expectedMode:other})).toMatchObject({ok:false,code:"review_changed",dispatchEnabled:false});
  const held=await reserveReleaseIntake(sql,s,selected);
  expect(held).toMatchObject({ok:true,state:"reserved",mode:l.kind,dispatchEnabled:false});
  if(!held.ok)throw Error("Fixture reservation did not pass: "+held.code);
  const duplicate=await reserveReleaseIntake(sql,s,selected);
  expect(await reserveReleaseIntake(sql,s,{...selected,expectedMode:other})).toMatchObject({ok:false,code:"review_changed",dispatchEnabled:false});
  expect(duplicate).toEqual(held);
  const worker={workspaceId:l.w,workerId:"fixture-worker-"+l.w,deploymentId:held.deploymentId};
  const leased=await claimReleaseIntake(sql,worker);
  if(!leased.ok||!leased.leaseToken)throw Error("Explicit owner-bound worker did not lease: "+JSON.stringify(leased));
  expect(leased).toMatchObject({state:"leased",dispatchId:held.dispatchId,mode:l.kind,generation:1,dispatchEnabled:false});
  const k:WorkerLease={workspaceId:l.w,deploymentId:held.deploymentId,workerId:worker.workerId,generation:leased.generation,leaseToken:leased.leaseToken};
  expect(await settleHeldReleaseIntake(sql,{...k,workerId:"another-fixture-worker"})).toMatchObject({ok:false,code:"lease_lost",dispatchEnabled:false});
  return {k,held,reviewed};
}
async function projection(sql:PlatformDbHandle,w:ReleaseWitness,actorId:string,role:"admin"|"viewer"){
  const q:ReleaseTuple={workspaceId:w.workspaceId,projectId:w.projectId,environmentId:w.environmentId,deploymentId:w.deploymentId,revisionId:w.revisionId};
  const [{record}]=await sql.query<{record:unknown}>("select public.zenith_read_release_observations($1::text::jsonb) record",[JSON.stringify({...q,principalId:actorId,role})]);
  return readObservationSnapshot(record,q);
}
async function localObservation(sql:PlatformDbHandle,group:Group,w:ReleaseWitness,other:Group) {
  const note=localRehearsalAppender(sql);
  const at=new Date().toISOString(),base={witness:w,origin:"local-rehearsal",observedAt:at};
  const prepared={...base,state:"validated_held",cutoverAt:at,artifactDigest:"sha256:"+"1".repeat(64),configDigest:"2".repeat(64),secretSetDigest:"3".repeat(64),originDigest:"4".repeat(64)};
  const result=await recordReleaseRehearsal({witness:w,source:"https",sequence:1,
    ports:{expected:async()=>prepared,probe:async challenge=>({...base,challenge,originDigest:prepared.originDigest,certificateValid:true,redirected:false,http:200}),
     readIngress:async()=>null,readTarget:async()=>null},append:note});
  expect(result).toBe("recorded");
  // A real worker callback for a different tenant is neither an audit write nor a read of this one.
  expect(await note({...w,workspaceId:other.w},{source:"https",sequence:2,code:"not_observed",observedAt:at,evidenceDigest:"a".repeat(64)})).toBe("refused");
  const own=await projection(sql,w,group.viewer,"viewer");
  expect(own).toMatchObject({origin:"local-rehearsal",mode:group.kind,publicServing:"not-verified",providerOutput:"not-collected",rollback:"not-verified",cleanup:"not-verified",available:1,entries:[{source:"https",code:"reachability_only",sequence:1}]});
  expect(await projection(sql,w,other.actor,"admin")).toBeUndefined();
  return own;
}
export async function checkJoinedHeldGate(sql:PlatformDbHandle,a:Group,b:Group,revokeA:()=>Promise<void>){
  checkLocal(sql);
  for(const l of [a,b]){
    expect(await reviewReleaseIntake(sql,{workspaceId:l.w,actorId:l.viewer},scope(l))).toMatchObject({ok:false,code:"denied"});
    expect(await reviewReleaseIntake(sql,{workspaceId:l.w,actorId:l===a?b.actor:a.actor},scope(l))).toMatchObject({ok:false,code:"denied"});
  }
  const x=await release(sql,a), y=await release(sql,b);
  expect(x.held.dispatchId).not.toBe(y.held.dispatchId);expect(x.held.reviewDigest).not.toBe(y.held.reviewDigest);
  for(const [l,v,other] of [[a,x,b],[b,y,a]] as const){
    expect(await claimReleaseIntake(sql,{...v.k,workspaceId:other.w})).toMatchObject({ok:false,code:"denied"});
    const releaseKey={...scope(l),deploymentId:v.held.deploymentId,revisionId:v.held.revisionId};
    const fence={workerId:v.k.workerId,generation:v.k.generation,leaseToken:v.k.leaseToken};
    const cap=await sql.tx(tx=>readHeldManagedAwsCapacity(tx,releaseKey,fence));
    if(l.kind==="zenith-managed"){
      expect(cap).toMatchObject({...releaseKey,state:"leased",mode:l.kind,leaseGeneration:v.k.generation,reviewDigest:v.reviewed.reviewDigest,reserved:v.reviewed.reserved});
      expect(cap).not.toHaveProperty("leaseToken");
      expect(await sql.tx(tx=>readHeldManagedAwsCapacity(tx,releaseKey,{...fence,leaseToken:"ee74b2ca-e55d-4ed4-9cf3-9479eb585edb"}))).toBeNull();
    }else expect(cap).toBeNull();
    const settled=await settleHeldReleaseIntake(sql,v.k);
    expect(settled).toMatchObject({ok:true,state:"validated_held",generation:1,dispatchEnabled:false,dispatchId:v.held.dispatchId});
    expect(await sql.tx(tx=>readHeldManagedAwsCapacity(tx,releaseKey,fence))).toBeNull();
    const [row]=await sql.query<{receipt:unknown;artifact:unknown;served:unknown;status:unknown;outputs:unknown}>(`select
      jsonb_build_object('workspaceId',r.workspace_id,'projectId',r.project_id,'environmentId',r.environment_id,
      'deploymentId',r.deployment_id,'revisionId',r.revision_id,'mode',r.mode,'generation',r.generation,'reviewDigest',r.review_digest,
      'sourceDigest',r.source_digest,'targetDigest',r.target_digest,'dispatchId',r.dispatch_id) receipt,
      r.artifact_digest artifact,e.deployed_revision_id served,d.status,d.data->'outputs' outputs
      from public.beta_release_intake r join public.environments e on (r.workspace_id,r.project_id,r.environment_id)=(e.workspace_id,e.project_id,e.id)
      join public.deployments d on (r.workspace_id,r.project_id,r.environment_id,r.deployment_id,r.revision_id)=(d.workspace_id,d.project_id,d.environment_id,d.id,d.revision_id)
      where r.workspace_id=$1 and r.deployment_id=$2`,[l.w,v.held.deploymentId]);
    expect(row).toMatchObject({artifact:null,served:null,status:"planning",outputs:[]});
    await localObservation(sql,l,Witness.parse(row.receipt),other);
  }
  expect(await cancelReleaseIntake(sql,subject(a),{...scope(a),deploymentId:x.held.deploymentId})).toMatchObject({ok:true,state:"cancelled",dispatchEnabled:false});
  const next=await release(sql,a);
  expect(next.held.deploymentId).not.toBe(x.held.deploymentId);
  await revokeA(); // actual installation-grant authority, not merely a simulated "denied" switch
  expect(await settleHeldReleaseIntake(sql,next.k)).toMatchObject({ok:true,state:"reconciliation_required",dispatchEnabled:false});
  expect(await reconcileHeldReleaseIntake(sql,subject(a),{...scope(a),deploymentId:next.held.deploymentId,generation:next.k.generation,intent:"retry"})).toMatchObject({ok:false,dispatchEnabled:false});
  const bReplay=await reserveReleaseIntake(sql,subject(b),{...scope(b),reviewDigest:y.reviewed.reviewDigest});
  expect(bReplay).toMatchObject({ok:true,state:"validated_held",deploymentId:y.held.deploymentId,dispatchEnabled:false});
  const [stats]=await sql.query<{published:number;unscoped:number}>(`select (select count(*)::int from public.environments where deployed_revision_id is not null) published,
    (select count(*)::int from public.beta_release_intake where artifact_digest is not null) unscoped`);
  expect(stats).toEqual({published:0,unscoped:0});
}
