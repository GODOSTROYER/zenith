/** Verified in a newly created, persisted local PGlite DB. Restart is real, calls queue
 * on ONE embedded writer; this is not a two-server/live Supabase/AWS concurrency test. */
import {mkdtemp,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {PGlite} from "@electric-sql/pglite";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {readObservationSnapshot,type ReleaseWitness} from "@/lib/beta/release-evidence/contract";
import {localRehearsalAppender} from "@/lib/server/beta-release-observation";
import type {RehearsalNote} from "@/lib/beta/release-evidence/rehearsal";
let pg:PGlite,dir:string;
const digest=(s:string)=>s.repeat(64),d=(t:string)=>digest(t);
const witness=(i:number):ReleaseWitness=>({workspaceId:"ws"+i,projectId:"pr"+i,environmentId:"en"+i,deploymentId:"de"+i,revisionId:"re"+i,
  mode:i===1?"customer-owned":"zenith-managed",reviewDigest:d("1"),sourceDigest:d("2"),targetDigest:d("3"),dispatchId:"91f2656c-bafc-4b7d-aba5-9c288c127b0"+i,generation:1});
const w=witness(1);
const scope=(r:ReleaseWitness)=>({workspaceId:r.workspaceId,projectId:r.projectId,environmentId:r.environmentId,deploymentId:r.deploymentId,revisionId:r.revisionId});
const note:RehearsalNote={source:"build",code:"build_started",sequence:1,observedAt:"",evidenceDigest:d("d")};
function sqlRows<T=Record<string,unknown>>(statement:string,params:readonly unknown[]=[]){return pg.query<T>(statement,[...params]).then(a=>a.rows);}
async function rpc(r:unknown){return (await sqlRows<{v:unknown}>("select public.zenith_read_release_observations($1::jsonb) as v",[JSON.stringify(r)]))[0].v;}
const read=(r:ReleaseWitness,over={})=>rpc({...scope(r),principalId:"member"+r.workspaceId.slice(2),role:"viewer",...over});
const write=(r:ReleaseWitness,n:RehearsalNote)=>localRehearsalAppender({query:sqlRows})(r,n);
async function seed(i:number){
 const s=witness(i),p=scope(s);
 await pg.query("insert into public.members(id,workspace_id,role) values ($1,$2,'viewer')",["member"+i,s.workspaceId]);
 await pg.query("insert into public.projects(id,workspace_id,slug,name) values($1,$2,'same','same')",[p.projectId,p.workspaceId]);
 await pg.query("insert into public.environments(id,workspace_id,project_id,class,active_deployment_id) values($1,$2,$3,'staging',$4)",[p.environmentId,p.workspaceId,p.projectId,p.deploymentId]);
 await pg.query("insert into public.revisions(id,workspace_id,project_id,number) values($1,$2,$3,1)",[p.revisionId,p.workspaceId,p.projectId]);
 await pg.query("insert into public.deployments(id,workspace_id,project_id,environment_id,revision_id,status,data) values($1,$2,$3,$4,$5,'planning',$6::jsonb)",[p.deploymentId,p.workspaceId,p.projectId,p.environmentId,p.revisionId,JSON.stringify({guidedReviewHeld:true})]);
 // Seed the canonical product tables (not a capability to admit releases); independent lane 2 tests the real admission/RPC.
 await pg.query(`insert into public.reviewed_deployment_outbox(workspace_id,project_id,environment_id,review_token,requested_by,revision_id,deployment_id,revision_number,connection_id,platform_connection_id,project_version,environment_version,connection_version,requires_approval,intake_mode)
 values($1,$2,$3,$4,'fixture-admin',$5,$6,1,$7,$7,1,1,$8,false,$9)`,[p.workspaceId,p.projectId,p.environmentId,s.reviewDigest,p.revisionId,p.deploymentId,i===1?"local-record":null,i===1?1:null,s.mode]);
 await pg.query(`insert into public.beta_release_intake(workspace_id,project_id,environment_id,deployment_id,revision_id,requested_by,mode,review_digest,source_digest,target_digest,manifest_digest,release_basis,commit_sha,service_id,region,dispatch_id,state,generation,expiry,upper_cost_milli_usd,global_policy_version,workspace_policy_version)
 values($1,$2,$3,$4,$5,'fixture-admin',$6,$7,$8,$9,$9,$8,$10,'svc','us-east-1',$11,'validated_held',1,clock_timestamp()+interval '1 hour',10,1,1)`,
  [p.workspaceId,p.projectId,p.environmentId,p.deploymentId,p.revisionId,s.mode,s.reviewDigest,s.sourceDigest,s.targetDigest,"a".repeat(40),s.dispatchId]);
}
beforeAll(async()=>{
 dir=await mkdtemp(join(tmpdir(),"zenith-test-release-rehearsal-"));pg=new PGlite(dir);
 await pg.exec("create role service_role nologin; create role anon nologin; create role authenticated nologin;");
 for(const f of ["0001_system_of_record.sql","0027_product_flush_atomic.sql","0032_reviewed_deployment_outbox.sql","0034_cancel_reviewed_hold.sql","0035_held_manifest_preflight.sql","0036_beta_release_intake.sql","0038_beta_release_observations.sql","0038_beta_release_observations.sql"])
    await pg.exec(await readFile("supabase/migrations/"+f,"utf8"));
 await seed(1);await seed(2); note.observedAt=new Date().toISOString();
},60000);
afterAll(async()=>{try{await pg?.close();}finally{if(dir)await rm(dir,{recursive:true,force:true});}});
describe("exact release observation database",()=>{
 it("append writer only; browser cannot even read, server service role cannot manufacture physical evidence",async()=>{
  const a="public.zenith_append_release_rehearsal(jsonb,jsonb)",r="public.zenith_read_release_observations(jsonb)";
  await expect(sqlRows("select has_function_privilege('anon',$1,'execute') as anon,has_function_privilege('authenticated',$1,'execute') as member,has_function_privilege('service_role',$1,'execute') as api,has_function_privilege('service_role',$2,'execute') as read,has_function_privilege('authenticated',$2,'execute') as directread,has_table_privilege('service_role','public.beta_release_observations','insert') as directwrite",[a,r])).resolves.toEqual([{anon:false,member:false,api:false,read:true,directread:false,directwrite:false}]);
  expect(await write(w,note)).toBe("recorded");expect(await Promise.all([write(w,note),write(w,note)])).toEqual(["replayed","replayed"]);
  expect(await write(w,{...note,evidenceDigest:d("9")})).toBe("conflict");
  for(const change of [{generation:0},{deploymentId:"not-a-run"},{workspaceId:"ws2"},{revisionId:"re2"},{dispatchId:witness(2).dispatchId},{sourceDigest:d("f")},{mode:"zenith-managed" as const}])expect(await write({...w,...change},note)).toBe("refused");
  expect(await write(w,{...note,sequence:3,observedAt:new Date(Date.now()-999999).toISOString()})).toBe("stale");
  expect(await write(w,{...note,sequence:3,code:"health_reported"})).toBe("refused");
 });
 it("persists through DB restart; rejects stale/names-only cross-scope/downgrade and never returns raw payloads, digests or a promotion",async()=>{
  await pg.close();pg=new PGlite(dir);const raw=await read(w);
  const parsed=readObservationSnapshot(raw,scope(w));expect(parsed).toMatchObject({origin:"local-rehearsal",mode:w.mode,available:1,entries:[{source:"build",code:"build_started"}],publicServing:"not-verified",providerOutput:"not-collected",rollback:"not-verified",cleanup:"not-verified"});
  expect(Object.keys((parsed?.entries??[])[0]).sort()).toEqual(["code","observedAt","sequence","source"]);
  expect(JSON.stringify(raw)).not.toMatch(/evidenceDigest|artifact|dispatch|secret|https:\/\/|fixture-admin|reviewDigest/i);
  for(const v of [{principalId:"member2"},{role:"admin"},{projectId:"pr2"},{revisionId:"re2"},{environmentId:"en2"},{unknown:"discard-not-allowed"}])expect(await read(w,v)).toBeNull();
  expect(readObservationSnapshot(await read(witness(2)),scope(witness(2)))).toMatchObject({available:0,mode:"zenith-managed"});
  expect(await write(witness(2),{...note,observedAt:new Date().toISOString()})).toBe("recorded");
  expect(await write(w,{...note,sequence:4,observedAt:new Date().toISOString()})).toBe("recorded");
  expect(await write(w,{...note,sequence:3,observedAt:new Date().toISOString()})).toBe("stale");
  expect((await sqlRows("select deployed_revision_id as serving from public.environments order by id"))).toEqual([{serving:null},{serving:null}]);
 });
 it("stops recording when the source is no longer held or the member revoked; historical notes are not current authorization",async()=>{
  await pg.query("update public.reviewed_deployment_outbox set state='cancelled',cancelled_at=clock_timestamp(),cancelled_by='fixture-admin' where deployment_id=$1",[w.deploymentId]);
  expect(await write(w,{...note,sequence:5,observedAt:new Date().toISOString()})).toBe("refused");
  await pg.query("delete from public.members where workspace_id=$1",[w.workspaceId]);expect(await read(w)).toBeNull();
 });
});
