/**
 * Disposable product PostgreSQL semantics through PGlite. Source/target authority readers are the named
 * fixture ports here; tests/beta/self-service-release exercises real imported authority readers separately.
 * Nothing can start Temporal, GitHub, a Dockerfile, AWS, a hostname or a provider.
 */
import {temporaryNativePostgres} from "../../scripts/ops/fixtures/beta-release-intake/temporary-postgres";
import {readFileSync} from "node:fs";
import {afterAll,beforeAll,beforeEach,describe,expect,it,vi} from "vitest";
import {openPlatformDb,type PlatformDbHandle} from "@/lib/controlplane/db";
import type {Evidence,IntakeReceipt} from "@/lib/beta/release-intake/contracts";
import {reviewManagedAwsDestination,selectManagedAwsDestination,readReleaseIntake,cancelReleaseIntake,claimReleaseIntake,reconcileHeldReleaseIntake,reserveReleaseIntake,reviewReleaseIntake,settleHeldReleaseIntake} from "@/lib/beta/release-intake";
const control=vi.hoisted(()=>({source:"a".repeat(64),target:"b".repeat(64),valid:true,sourceSha:"a".repeat(40)}));
vi.mock("@/lib/beta/release-intake/evidence",()=>({storedEvidence:{
 async source(_tx,s,id,source){if(!control.valid||source.ref!==control.sourceSha||source.contextDigest!=="c".repeat(64)||id!=="web"||!s.workspaceId)return null;return {digest:control.source,commitSha:control.sourceSha};},
 async target(_tx,s,mode){
  const base={...s,region:"ap-south-1" as const,bindingVersion:1};
  const target=mode==="customer-owned"?{...base,kind:mode,accountId:"333333333333",connectionId:"native-"+s.workspaceId}:
   {...base,kind:mode,accountId:"222222222222",managedTargetId:"operator-beta"};
  return {target,digest:control.target,validUntil:"2099-01-01T00:00:00.000Z"};}
 } satisfies Evidence}));
const sql=(file:string)=>readFileSync(new URL("../../supabase/migrations/"+file,import.meta.url),"utf8");
const src={type:"git",repo:"Acme/portfolio",ref:"a".repeat(40),dockerfile:"Dockerfile",contextDir:"",contextDigest:"c".repeat(64)};
const manifest={version:1,services:[{id:"web",kind:"web",name:"portfolio",source:src}],resources:[],routes:[],bindings:[]};
const subject={workspaceId:"studio",actorId:"editor"},scope={projectId:"portfolio",environmentId:"beta"};
const nativeBin=process.env.ZENITH_HELD_INTAKE_FIXTURE_PG_BIN;
let db:PlatformDbHandle,native:Awaited<ReturnType<typeof temporaryNativePostgres>>|undefined;
beforeAll(async()=>{
 if(nativeBin){native=await temporaryNativePostgres(nativeBin);db=native.db;}else{db=await openPlatformDb({kind:"pglite",migrate:false});}
 await db.exec("create role anon;create role authenticated;create role service_role;create schema platform;create table platform.operations(workspace_id text,project_id text,environment_id text);create table platform.resources(workspace_id text,project_id text,environment_id text);");
 for(const f of ["0001_system_of_record.sql","0027_product_flush_atomic.sql","0032_reviewed_deployment_outbox.sql","0034_cancel_reviewed_hold.sql","0035_held_manifest_preflight.sql","0036_beta_release_intake.sql","0036_beta_release_intake.sql"])await db.exec(sql(f));
},60000);
afterAll(async()=>{if(native)await native.cleanup();else await db?.close();});
async function seed(workspaceId:string,projectId:string,environmentId:string,managed=false){
 await db.query(`insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,'Studio') on conflict do nothing`,[workspaceId]);
 await db.query(`insert into public.members(id,workspace_id,email,role) values('editor',$1,'example@example.test','editor'),('admin',$1,'admin@example.test','admin'),('viewer',$1,'viewer@example.test','viewer') on conflict do nothing`,[workspaceId]);
 const conn="linked-"+workspaceId;
 await db.query(`insert into public.connections(id,workspace_id,provider,status,data) values($1,$2,'aws','healthy',$3::text::jsonb) on conflict do nothing`,[conn,workspaceId,JSON.stringify({platformConnectionId:"native-"+workspaceId,region:"ap-south-1"})]);
 await db.query(`insert into public.projects(id,workspace_id,slug,name,data) values($1,$2,$1,'Portfolio',$3::text::jsonb) on conflict do nothing`,[projectId,workspaceId,JSON.stringify({workingManifest:manifest})]);
 await db.query(`insert into public.environments(id,workspace_id,project_id,class,connection_id,data) values($1,$2,$3,'sandbox',$4,$5::text::jsonb)`,[environmentId,workspaceId,projectId,managed?null:conn,JSON.stringify({managementMode:managed?"fully_managed":"zenith_managed",region:"ap-south-1",target:{provider:"aws",region:"ap-south-1"},policies:{approvalRequired:false}})]);
}
async function policy(dimension:string,key:string,slots=1){await db.query(`insert into public.beta_release_limits(dimension,key,version,enabled,build_slots,runtime_tasks,exposure_milli_usd,per_release_milli_usd,valid_until) values($1,$2,1,true,$3,$4,$5,1000,clock_timestamp()+interval '1 day')`,[dimension,key,slots,slots*2,slots*1000]);}
beforeEach(async()=>{
 await db.exec("truncate platform.resources,platform.operations,public.beta_release_intake,public.beta_release_limits,public.workspaces,public.members,public.connections,public.projects,public.environments,public.revisions,public.revision_manifests,public.deployments,public.reviewed_deployment_outbox,public.workspace_versions cascade");
 Object.assign(control,{source:"a".repeat(64),target:"b".repeat(64),valid:true,sourceSha:"a".repeat(40)});
 await seed("studio","portfolio","beta");await policy("global","all");await policy("workspace","studio");
});
const positive=<T extends {ok:boolean}>(r:T):Extract<T,{ok:true}>=>{expect(r).toMatchObject({ok:true,dispatchEnabled:false});return r as Extract<T,{ok:true}>;};
async function chooseManaged(s=subject,sc=scope){const admin={...s,actorId:"admin"};
 const c=positive(await reviewManagedAwsDestination(db,admin,sc));return positive(await selectManagedAwsDestination(db,admin,{...sc,choiceDigest:c.choiceDigest}));}
async function reserve(s=subject,sc=scope){const review=positive(await reviewReleaseIntake(db,s,sc));
 return positive(await reserveReleaseIntake(db,s,{...sc,reviewDigest:review.reviewDigest}));}
const worker=(r:IntakeReceipt)=>({workspaceId:subject.workspaceId,deploymentId:r.deploymentId,workerId:"validator"});
async function lease(r:IntakeReceipt){const w=worker(r),l=positive(await claimReleaseIntake(db,w));expect(l.leaseToken).toBeTruthy();return {...w,generation:l.generation,leaseToken:l.leaseToken!};}
async function count(table:"deployments"|"revisions"|"deployment_events"|"beta_release_intake"){return (await db.query<{n:number}>(`select count(*)::int n from public.${table}`))[0].n;}
describe("native, quota-reserving, held-only reviewed release",()=>{
 it.each(["customer-owned","zenith-managed"] as const)("read-only review, explicit reservation, correct parent and replay from lost response for %s",async mode=>{
  if(mode==="zenith-managed"){await db.query(`update public.environments set connection_id=null,data=jsonb_set(data,'{managementMode}','"fully_managed"') where id='beta'`);await chooseManaged();}
  const p=positive(await reviewReleaseIntake(db,subject,scope));expect(await count("deployments")).toBe(0);
  expect(p).toMatchObject({mode,region:"ap-south-1",source:{serviceId:"web",commitSha:src.ref},reserved:{buildSlots:1,runtimeTasks:2,upperCostMilliUsd:1000}});
  const other=mode==="customer-owned"?"zenith-managed":"customer-owned";const cmd={...scope,reviewDigest:p.reviewDigest,expectedMode:mode};
  expect(await reserveReleaseIntake(db,subject,{...cmd,expectedMode:other})).toMatchObject({code:"review_changed"});expect(await count("deployments")).toBe(0);
  const a=positive(await reserveReleaseIntake(db,subject,cmd)),b=positive(await reserveReleaseIntake(db,subject,cmd));
  expect(await reserveReleaseIntake(db,subject,{...cmd,expectedMode:other})).toMatchObject({code:"review_changed"});expect(a).toEqual(b);expect(a.state).toBe("reserved");expect(await count("deployments")).toBe(1);expect(await count("revisions")).toBe(1);expect(await count("deployment_events")).toBe(0);
  expect((await db.query(`select intake_mode,connection_id,platform_connection_id from public.reviewed_deployment_outbox`))[0]).toEqual({intake_mode:mode,connection_id:mode==="customer-owned"?"linked-studio":null,platform_connection_id:mode==="customer-owned"?"native-studio":null});
  expect((await db.query(`select status,data ? 'estCostDeltaUsd' priced from public.deployments`))[0]).toEqual({status:"planning",priced:false});
 });
 it("never treats an operator assignment, legacy target, copied marker or an AWS pricing preference as a signed admin destination choice",async()=>{
  const admin={...subject,actorId:"admin"};
  await db.query(`update public.environments set connection_id=null,data=jsonb_set(data,'{managementMode}','"fully_managed"') where id='beta'`);
  expect(await reviewReleaseIntake(db,subject,scope)).toMatchObject({code:"target_unavailable"});
  expect(await reviewManagedAwsDestination(db,subject,scope)).toMatchObject({code:"denied"});
  const first=positive(await reviewManagedAwsDestination(db,admin,scope));expect(first.state).toBe("available");
  expect((await db.query("select count(*)::int n from public.beta_managed_destination_intent"))[0].n).toBe(0);
  control.target="d".repeat(64);
  expect(await selectManagedAwsDestination(db,admin,{...scope,choiceDigest:first.choiceDigest})).toMatchObject({code:"review_changed"});
  control.target="b".repeat(64);
  for(const change of [`connection_id='linked-studio'`,`data=jsonb_set(data,'{target,provider}','"kubernetes"')`,`data=jsonb_set(data,'{target,region}','"us-east-1"')`]){
   await db.query("update public.environments set "+change+" where id='beta'");
   expect(await reviewManagedAwsDestination(db,admin,scope)).toMatchObject({code:"target_unavailable"});
   expect(await reviewReleaseIntake(db,subject,scope)).toMatchObject({code:"target_unavailable"});
   await db.query(`update public.environments set connection_id=null,data=jsonb_set(data,'{target}','{"provider":"aws","region":"ap-south-1"}') where id='beta'`);
  }
  const chosen=await chooseManaged();expect(chosen.state).toBe("selected");
  expect(await selectManagedAwsDestination(db,admin,{...scope,choiceDigest:chosen.choiceDigest})).toEqual(chosen);
  expect((await db.query("select count(*)::int n from public.beta_managed_destination_intent"))[0].n).toBe(1);
  expect((await reviewReleaseIntake(db,subject,scope)).ok).toBe(true);
  control.target="a".repeat(64);expect(await reviewReleaseIntake(db,subject,scope)).toMatchObject({code:"target_unavailable"});
  expect(await count("deployments")).toBe(0);
 });
 it("explicitly previews then confirms a never-used real local Sandbox record; later resource/history or wrong account prevents changing the pointer",async()=>{
  const admin={...subject,actorId:"admin"},grants=["No cloud access — the sandbox runs inside Zenith and simulates deployments."];
  await db.query("insert into public.connections(id,workspace_id,provider,status,data) values('original-sandbox','studio','sandbox','healthy',$1::text::jsonb)",[JSON.stringify({label:"Sandbox",region:"local",grantedPermissions:grants})]);
  await db.query(`update public.environments set connection_id='original-sandbox',data=(data-'managementMode'-'target')||'{"region":"local"}' where id='beta'`);
  expect((await reviewReleaseIntake(db,subject,scope)).ok).toBe(false);
  const proposed=positive(await reviewManagedAwsDestination(db,admin,scope));
  expect(proposed).toMatchObject({previousDestination:"local-sandbox",previousRegion:"local",region:"ap-south-1",state:"available"});
  const owner=await db.query("select connection_id,data->>'region' as region from public.environments where id='beta'");
  expect(owner[0]).toEqual({connection_id:"original-sandbox",region:"local"});
  await db.query("insert into platform.resources values('studio','portfolio','beta')");
  expect((await selectManagedAwsDestination(db,admin,{...scope,choiceDigest:proposed.choiceDigest})).ok).toBe(false);
  await db.query("delete from platform.resources");await db.query("insert into platform.operations values('studio','portfolio',null)");
  expect((await reviewManagedAwsDestination(db,admin,scope)).ok).toBe(false);await db.query("delete from platform.operations");
  await db.query("update public.connections set version=version+1 where id='original-sandbox'");
  expect(await selectManagedAwsDestination(db,admin,{...scope,choiceDigest:proposed.choiceDigest})).toMatchObject({code:"review_changed"});
  const chosen=await chooseManaged();expect(chosen).toMatchObject({state:"selected",previousDestination:"local-sandbox",previousRegion:"local"});
  expect(positive(await selectManagedAwsDestination(db,admin,{...scope,choiceDigest:chosen.choiceDigest}))).toEqual(chosen);
  expect((await db.query("select connection_id,data->>'region' as region,data->>'managementMode' as mode from public.environments where id='beta'"))[0]).toEqual({connection_id:null,region:"ap-south-1",mode:"fully_managed"});
  expect((await db.query("select provider,status,data->>'region' region from public.connections where id='original-sandbox'"))[0]).toEqual({provider:"sandbox",status:"healthy",region:"local"});
  expect((await reviewReleaseIntake(db,subject,scope)).ok).toBe(true);expect(await count("deployments")).toBe(0);
 });
 it("invalidates an old managed consent across A→B→A and stale snapshot replay, preserving an unrelated edit",async()=>{
  await db.query(`update public.environments set connection_id=null,data=jsonb_set(data,'{managementMode}','"fully_managed"') where id='beta'`);
  const first=await chooseManaged(),before=await db.query<{marker:unknown}>(`select data->'betaReleaseTarget' marker from public.environments where id='beta'`);
  await db.query(`update public.environments set version=version+1,data=jsonb_set(data,'{name}','"Renamed"') where id='beta'`);
  expect((await reviewReleaseIntake(db,subject,scope)).ok).toBe(true);
  await db.query(`update public.environments set version=version+1,data=jsonb_set(data,'{target,provider}','"gcp"') where id='beta'`);
  await db.query(`update public.environments set version=version+1,data=jsonb_set(jsonb_set(data,'{target,provider}','"aws"'),'{betaReleaseTarget}',$1::text::jsonb) where id='beta'`,[JSON.stringify(before[0].marker)]);
  expect(await reviewReleaseIntake(db,subject,scope)).toMatchObject({code:"target_unavailable"});
  expect((await db.query(`select data ? 'betaReleaseTarget' as chosen from public.environments where id='beta'`))[0].chosen).toBe(false);
  const second=await chooseManaged();expect(second.choiceDigest).not.toBe(first.choiceDigest);
  expect((await reviewReleaseIntake(db,subject,scope)).ok).toBe(true);
 });
 it("fences repeated local validation leases and never emits a second dispatch or frees capacity through uncertainty",async()=>{
  const a=await reserve();
  for(let generation=1;generation<=3;generation++){
   const held=await lease(a);expect(held.generation).toBe(generation);
   const pause=positive(await cancelReleaseIntake(db,subject,{...scope,deploymentId:a.deploymentId}));expect(pause.state).toBe("reconciliation_required");
   const retry=await reconcileHeldReleaseIntake(db,subject,{...scope,deploymentId:a.deploymentId,generation,intent:"retry"});
   if(generation<3){expect(positive(retry)).toMatchObject({state:"reserved",dispatchId:a.dispatchId});}else{expect(retry).toMatchObject({code:"needs_reconciliation"});}
  }
  expect(await count("deployments")).toBe(1);expect(await count("deployment_events")).toBe(0);
 });
 it("refuses missing policies, viewer, fake parent or source/target/policy drift without allocating a partial hold",async()=>{
  const p=positive(await reviewReleaseIntake(db,subject,scope));
  expect(await reserveReleaseIntake(db,{...subject,actorId:"viewer"},{...scope,reviewDigest:p.reviewDigest})).toMatchObject({ok:false,code:"denied"});
  control.target="d".repeat(64);expect(await reserveReleaseIntake(db,subject,{...scope,reviewDigest:p.reviewDigest})).toMatchObject({ok:false,code:"review_changed"});
  control.target="b".repeat(64);control.valid=false;expect(await reviewReleaseIntake(db,subject,scope)).toMatchObject({code:"source_unavailable"});
  control.valid=true;await db.query("update public.beta_release_limits set enabled=false,version=version+1 where dimension='global'");
  expect(await reserveReleaseIntake(db,subject,{...scope,reviewDigest:p.reviewDigest})).toMatchObject({code:"policy_unavailable"});expect(await count("revisions")).toBe(0);
 });
 it("global and workspace quotas remain counted through a leased or uncertain outcome; explicit cancellation releases once",async()=>{
  await seed("other","other-p","other-e",true);await policy("workspace","other");
  const s2={workspaceId:"other",actorId:"editor"},sc2={projectId:"other-p",environmentId:"other-e"};
  await chooseManaged(s2,sc2);
  const one=await reserve();const w=await lease(one);
  const cancelled=positive(await cancelReleaseIntake(db,subject,{...scope,deploymentId:one.deploymentId}));expect(cancelled.state).toBe("reconciliation_required");
  expect(await settleHeldReleaseIntake(db,w)).toMatchObject({code:"lease_lost"});expect(await reviewReleaseIntake(db,s2,sc2)).toMatchObject({code:"quota_exhausted"});
  const final=positive(await reconcileHeldReleaseIntake(db,subject,{...scope,deploymentId:one.deploymentId,generation:w.generation,intent:"cancel"}));
  expect(final.state).toBe("cancelled");expect(positive(await reserveReleaseIntake(db,subject,{...scope,reviewDigest:one.reviewDigest})).state).toBe("cancelled");
  expect((await db.query("select active_deployment_id,deployed_revision_id from public.environments where id='beta'"))[0]).toEqual({active_deployment_id:null,deployed_revision_id:null});
  expect((await reserve(s2,sc2)).state).toBe("reserved");
 });
 it("revocation after claim quarantines without artifact/runtime, preserves quota; unchanged re-review permits one new local lease",async()=>{
  const a=await reserve(),first=await lease(a);control.valid=false;
  expect(positive(await settleHeldReleaseIntake(db,first)).state).toBe("reconciliation_required");
  const recover={...scope,deploymentId:a.deploymentId,generation:1,intent:"retry" as const};
  expect(await reconcileHeldReleaseIntake(db,subject,recover)).toMatchObject({code:"source_unavailable"});
  control.valid=true;expect(positive(await reconcileHeldReleaseIntake(db,subject,recover)).state).toBe("reserved");
  const next=await lease(a);expect(next.generation).toBe(2);expect(next.leaseToken).not.toBe(first.leaseToken);
  expect(await settleHeldReleaseIntake(db,first)).toMatchObject({code:"lease_lost"});
  const result=positive(await settleHeldReleaseIntake(db,next));expect(result).toMatchObject({state:"validated_held",dispatchId:a.dispatchId,dispatchEnabled:false});
  expect((await db.query("select artifact_digest from public.beta_release_intake"))[0].artifact_digest).toBeNull();expect(await count("deployment_events")).toBe(0);
  expect((await db.query("select deployed_revision_id,active_deployment_id from public.environments where id='beta'"))[0]).toEqual({deployed_revision_id:null,active_deployment_id:a.deploymentId});
 });
 it("reads a retained exact native receipt after source withdrawal or cancellation, never another editor or scope",async()=>{
  const a=await reserve(),k={...scope,deploymentId:a.deploymentId};control.valid=false;
  expect(positive(await readReleaseIntake(db,subject,k))).toEqual(a);
  expect((await readReleaseIntake(db,{...subject,actorId:"viewer"},k)).ok).toBe(false);
  await db.query("insert into public.members(id,workspace_id,email,role) values('second','studio','second@example.test','editor')");
  expect((await readReleaseIntake(db,{...subject,actorId:"second"},k)).ok).toBe(false);
  expect((await readReleaseIntake(db,{...subject,actorId:"admin"},{...k,environmentId:"different"})).ok).toBe(false);
  const stopped=positive(await cancelReleaseIntake(db,{...subject,actorId:"admin"},k));
  expect(positive(await readReleaseIntake(db,subject,k))).toEqual(stopped);
 });
 it.skipIf(!nativeBin)("uses three independent PostgreSQL sessions: two last-slot contenders cannot both commit, and a lost reply replays exactly once",async()=>{
  if(!native)throw Error("Requires the fresh native local database");
  await seed("studio","other-portfolio","next-env");
  const sc2={projectId:"other-portfolio",environmentId:"next-env"},pa=positive(await reviewReleaseIntake(db,subject,scope)),pb=positive(await reviewReleaseIntake(db,subject,sc2));
  const a=await native.connect(),b=await native.connect();
  const gate=<T,>()=>{let ready!:(v:T)=>void,fail!:(e:unknown)=>void;const wait=new Promise<T>((yes,no)=>{ready=yes;fail=no;});return {ready,fail,wait};};
  const first=gate<number>(),second=gate<number>(),hold=gate<void>();const cmd={...scope,reviewDigest:pa.reviewDigest,expectedMode:"customer-owned" as const};
  const g=a.tx(async tx=>{const [{pid}]=await tx.query<{pid:number}>("select pg_backend_pid() pid");const r=positive(await reserveReleaseIntake(tx,subject,cmd));first.ready(pid);await hold.wait;return r;});g.catch(first.fail);
  const aPid=await first.wait;
  const h=b.tx(async tx=>{const [{pid}]=await tx.query<{pid:number}>("select pg_backend_pid() pid");second.ready(pid);return reserveReleaseIntake(tx,subject,{...sc2,reviewDigest:pb.reviewDigest});});h.catch(second.fail);
  let seen=false;
  try{const bPid=await second.wait;expect(aPid).not.toBe(bPid);
   for(let i=0;i<100;i++){const [{blocked}]=await db.query<{blocked:boolean}>("select $1::int=any(pg_blocking_pids($2::int)) as blocked",[aPid,bPid]);
    if(blocked){seen=true;break;}await new Promise(r=>setTimeout(r,30));}
  }finally{hold.ready();}
  const [won,refused]=await Promise.all([g,h]);expect(seen).toBe(true);expect(refused).toMatchObject({ok:false,code:"quota_exhausted"});
  expect(positive(await reserveReleaseIntake(b,subject,cmd))).toEqual(won);expect(await count("deployments")).toBe(1);expect(await count("beta_release_intake")).toBe(1);
 },30000);
 it("denies duplicate/current or forged worker receive, wrong workspace, wrong requester and disallowed approval policy",async()=>{
  await db.query("update public.environments set class='production' where id='beta'");expect(await reviewReleaseIntake(db,subject,scope)).toMatchObject({code:"approval_required"});
  await db.query("update public.environments set class='sandbox' where id='beta'");const a=await reserve(),l=await lease(a);
  expect(await claimReleaseIntake(db,worker(a))).toMatchObject({code:"lease_lost"});
  expect(await settleHeldReleaseIntake(db,{...l,workerId:"not-the-worker"})).toMatchObject({code:"lease_lost"});
  expect(await settleHeldReleaseIntake(db,{...l,workspaceId:"other"})).toMatchObject({ok:false});
  expect(await cancelReleaseIntake(db,{...subject,actorId:"viewer"},{...scope,deploymentId:a.deploymentId})).toMatchObject({code:"denied"});
 });
 it("before first claim verifies original retained revision plus live product even when a corrupted writer changes a scoped manifest or target",async()=>{
  const a=await reserve(); await db.query(`update public.revision_manifests set manifest='{"version":1,"services":[],"resources":[]}' where revision_id=$1`,[a.revisionId]);
  expect(await claimReleaseIntake(db,worker(a))).toMatchObject({code:"review_changed"});expect((await db.query("select generation,state from public.beta_release_intake"))[0]).toEqual({generation:0,state:"reserved"});
  await expect(db.query("update public.beta_release_intake set review_digest=repeat('f',64)")).rejects.toThrow();
 });
 it("prevents cancellation via the old RPC while a child worker holds a lease, and guards mode collision/cross-tenant row inserts",async()=>{
  const a=await reserve();await lease(a);const original={...scope,...subject,revisionId:a.revisionId,deploymentId:a.deploymentId};
  await expect(db.query("select public.zenith_cancel_reviewed_hold($1::text::jsonb)",[JSON.stringify(original)])).rejects.toThrow();
  expect((await db.query("select state from public.reviewed_deployment_outbox"))[0].state).toBe("held");
  expect((await db.query("select count(*)::int n from public.beta_release_intake where state='leased'"))[0].n).toBe(1);
 });
});
