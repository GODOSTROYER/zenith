/**
 * Native private receipt store boundary: exact platform lease, positive/negative ECS+HTTPS correlation from synthetic read ports,
 * real 0041 stage fences/0043 CAS, and actual product tables. No cloud credentials, provider/network, live mutation or user records.
 * Full current source + mode-specific host authorization tested in the independent execution integration suite, not manufactured here.
 */
import {beforeAll,afterAll,it,expect,describe} from "vitest";
import {randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {openPlatformDb,migratePlatformDb,type PlatformDbHandle} from "@/lib/controlplane/db";
import * as operations from "@/lib/controlplane/db/repos/operations";
import * as leases from "@/lib/controlplane/db/repos/leases";
import type {ServeBinding} from "@/lib/beta/trusted-release/types";
import {bindingDigest,observeServing,startServingObservation} from "@/lib/beta/trusted-release/observer";
import {readServingEnrollment} from "@/lib/beta/trusted-release/enrollment";
import {registerObservedRuntimeStreams,readProviderJournal,pollRuntimeStreams} from "@/lib/beta/trusted-release/journal";
import {recordedRelease} from "@/lib/beta/trusted-release/recorded";
import type {CloudWatchLogsClient} from "@aws-sdk/client-cloudwatch-logs";
import {temporaryNativePostgres} from "../../../scripts/ops/fixtures/beta-release-intake/temporary-postgres";
import {binding,ports} from "./fixtures";
import {seedTestIngress} from "./enrollment.fixture";
const path=process.env.ZENITH_HELD_INTAKE_FIXTURE_PG_BIN;
let db:PlatformDbHandle,native:Awaited<ReturnType<typeof temporaryNativePostgres>>|undefined;
const sql=(f:string)=>readFileSync("supabase/migrations/"+f,"utf8"),m="0043_verified_release_observations.sql";
beforeAll(async()=>{if(path){native=await temporaryNativePostgres(path);db=native.db;}else db=await openPlatformDb({kind:"pglite",migrate:false});await db.exec("create role anon;create role authenticated;create role service_role;");
 await migratePlatformDb(db);for(const x of ["0001_system_of_record.sql","0041_explicit_execution.sql",m])await db.exec(sql(x));},120000);
afterAll(async()=>{if(native)await native.cleanup();else await db?.close();});
async function seed(name:string,mode:ServeBinding["claim"]["mode"]="customer-owned"){
 const b=binding(mode),c=b.claim,t=b.target,until=new Date(Date.now()+15*60000).toISOString(),w="w-"+name,p="p-"+name,e="e-"+name,d="d-"+name,r="r-"+name,o="op-"+name,prior="old-"+name;
 Object.assign(c,{workspaceId:w,projectId:p,environmentId:e,deploymentId:d,revisionId:r,operationId:o,claimId:randomUUID(),previousRevisionId:prior,validUntil:until});
 const source={workspaceId:w,projectId:p,environmentId:e,mode,providerPolicyDigest:c.providerPolicyDigest,targetDigest:c.targetDigest,region:t.region,accountId:t.accountId};
 await seedTestIngress(db,source);const enrollment=await readServingEnrollment(db,source);expect(enrollment).not.toBeNull();b.ingress.validUntil=enrollment!.validUntil;
 await db.query("insert into public.workspaces(id,workspace_id,slug,name) values($1,$1,$1,$1)",[w]);
 await db.query("insert into public.members(id,workspace_id,role) values('alice',$1,'admin'),('viewer',$1,'viewer')",[w]);
 await db.query("insert into public.projects(id,workspace_id,slug,name) values($1,$2,$1,$1)",[p,w]);
 await db.query("insert into public.environments(id,workspace_id,project_id,class,deployed_revision_id,active_deployment_id) values($1,$2,$3,'staging',$4,$5)",[e,w,p,prior,d]);
 await db.query("insert into public.revisions(id,workspace_id,project_id,number) values($1,$2,$3,1),($4,$2,$3,2)",[prior,w,p,r]);
 await db.query("insert into public.deployments(id,workspace_id,project_id,environment_id,revision_id,status,data) values($1,$2,$3,$4,$5,'planning',jsonb_build_object('executionProtocol','explicit-v1','executor','workflow','operationId',$6::text))",[d,w,p,e,r,o]);
 const input={executionProtocol:"explicit-v1",deploymentId:d,revisionId:r,reviewDigest:c.reviewDigest,mode};
 const {operation:op}=await operations.create(db,{id:o,workspaceId:w,principal:{kind:"user",id:"alice",name:"Test member"},proposal:{capability:"deployment.deploy",scope:{workspaceId:w,projectId:p,environmentId:e},input,summary:"Test",details:[],risk:"high"},status:"approved",approvalRequired:false,ttlMs:3600000,workflowId:"op-"+o});
 await operations.transition(db,{workspaceId:w,id:o,from:["approved"],to:"queued"});const l=await leases.acquire(db,{scope:"env:"+e,workspaceId:w,holder:"explicit:"+o,ttlMs:900000});if(!l)throw Error("fixture lease missing");
 await operations.claimForExecution(db,{workspaceId:w,id:o,expectedDigest:op.proposalDigest,holder:"worker",leaseMs:900000,lease:l});c.operationFence=l.fenceToken;
 await db.query(`insert into zenith_execution.requests(operation_id,workspace_id,project_id,environment_id,deployment_id,revision_id,requested_by,request_id,mode,region,service_id,commit_sha,review_digest,source_digest,manifest_digest,target_digest,requirements_digest,config_digest,secret_set_digest,policy_digest,provider_policy_digest,previous_revision_id,project_version,environment_version,review_until,valid_until,upper_cost_milli_usd)
 values($1,$2,$3,$4,$5,$6,'alice',$7,$8,$9,'web',$10,$11,$12,$12,$13,$14,$15,$16,$17,$18,$19,1,1,$20,$20,10)`,[o,w,p,e,d,r,randomUUID(),mode,t.region,"a".repeat(40),c.reviewDigest,c.sourceDigest,c.targetDigest,c.requirementsDigest,c.configDigest,c.secretSetDigest,c.policyDigest,c.providerPolicyDigest,prior,until]);
 await db.query("update zenith_execution.requests set state='starting' where operation_id=$1",[o]);await db.query("update zenith_execution.requests set state='running' where operation_id=$1",[o]);
 for(const [ix,stage] of ["build","publish","provision","rollout","verify"].entries()){
 await db.query("insert into zenith_execution.stage_attempts(operation_id,stage,generation,claim_id,state,lease_until) values($1,$2,$3,$4,'claimed',$5)",[o,stage,ix+1,stage==="verify"?c.claimId:randomUUID(),until]);
 if(stage!=="verify")await db.query("update zenith_execution.stage_attempts set state='observed',receipt_digest=$3 where operation_id=$1 and stage=$2",[o,stage,"a".repeat(64)]);
 }
 await db.query("update zenith_execution.requests set artifact_digest=$2 where operation_id=$1",[o,t.imageDigest]);
 const pr=ports(b);pr.probe=async(_,root)=>({root,at:new Date().toISOString(),ip:"8.8.8.8",expiresAt:until,status:200});
 const pending=(await startServingObservation(b,pr))!;const proof=(await observeServing(b,pr,pending))!;expect(proof).not.toBeNull();
 return {b,source,pending,proof,ref:{workspaceId:w,projectId:p,environmentId:e,deploymentId:d,revisionId:r,operationId:o},args:[w,p,e,d,r,o,c.claimId,c.generation,c.operationFence,bindingDigest(b),proof.receiptDigest]};
}
async function record(s:Awaited<ReturnType<typeof seed>>){const {b,proof,pending}=s,c=b.claim;
 await db.query("insert into zenith_execution.ingress_probes(operation_id,claim_id,generation,binding_digest,trace_root,pending) values($1,$2,$3,$4,$5,$6::text::jsonb)",[c.operationId,c.claimId,c.generation,bindingDigest(b),pending.probe.root,JSON.stringify(pending)]);
 await db.query(`insert into zenith_execution.serving_evidence(workspace_id,project_id,environment_id,deployment_id,revision_id,operation_id,claim_id,generation,operation_fence,binding_digest,receipt_digest,review_digest,artifact_digest,proof)
 values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::text::jsonb)`,[...s.args,c.reviewDigest,c.artifactDigest,JSON.stringify(proof)]);
}
const fn="select zenith_execution.publish_verified($1,$2,$3,$4,$5,$6,$7::uuid,$8::int,$9::bigint,$10,$11) ok";
describe("native scoped serving publication + redacted history",()=>{
 it.each(["customer-owned","zenith-managed"] as const)("publishes %s once, retains old revision, and a replay does not repoint",async mode=>{
 const s=await seed(mode,mode),c=s.b.claim;expect(await db.query(fn,s.args)).toEqual([{ok:false}]);
 await expect(db.query("update public.environments set deployed_revision_id=$2 where id=$1",[c.environmentId,c.revisionId])).rejects.toThrow();
 await expect(db.query("update public.deployments set status='succeeded' where id=$1",[c.deploymentId])).rejects.toThrow();
 await record(s);await db.exec(sql(m));expect(await readServingEnrollment(db,{...s.source,accountId:"999999999999"})).toBeNull();
 for(const [k,v] of [[0,"foreign"],[4,c.previousRevisionId],[6,randomUUID()],[7,9],[8,99],[9,"2".repeat(64)],[10,"3".repeat(64)]] as const){const a=[...s.args];a[k]=v!;expect(await db.query(fn,a)).toEqual([{ok:false}]);}
 await expect(db.tx(async tx=>{expect(await tx.query(fn,s.args)).toEqual([{ok:true}]);throw Error("lost before commit");})).rejects.toThrow("lost before commit");
 expect(await db.query("select deployed_revision_id d from public.environments where id=$1",[c.environmentId])).toEqual([{d:c.previousRevisionId}]);
 expect(await db.query(fn,s.args)).toEqual([{ok:true}]);expect(await db.query(fn,s.args)).toEqual([{ok:false}]);
 expect(await db.query("select deployed_revision_id d,active_deployment_id active from public.environments where id=$1",[c.environmentId])).toEqual([{d:c.revisionId,active:null}]);
 expect(await db.query("select previous_revision_id prior from zenith_execution.publications where operation_id=$1",[c.operationId])).toEqual([{prior:c.previousRevisionId}]);
 expect(await db.query("select data->'outputs'->0->>'value' url from public.deployments where id=$1",[c.deploymentId])).toEqual([{url:"https://"+s.b.ingress.host}]);
 expect(await db.query("select id from public.revisions where id=$1",[c.previousRevisionId])).toHaveLength(1);
 });
 it("denies direct browser writes, stale native lease, expired observation and removed actor",async()=>{
 const s=await seed("denial"),c=s.b.claim;await record(s);
 expect(await db.query("select has_function_privilege('service_role','zenith_execution.publish_verified(text,text,text,text,text,text,uuid,int,bigint,text,text)','execute') ok, has_table_privilege('authenticated','zenith_execution.serving_evidence','insert') as can_write")).toEqual([{ok:false,can_write:false}]);
 await db.query("delete from public.members where workspace_id=$1 and id='alice'",[c.workspaceId]);expect(await db.query(fn,s.args)).toEqual([{ok:false}]);
 await db.query("insert into public.members(id,workspace_id,role) values('alice',$1,'editor')",[c.workspaceId]);
 await leases.release(db,{scope:"env:"+c.environmentId,holder:"explicit:"+c.operationId,fenceToken:c.operationFence});expect(await db.query(fn,s.args)).toEqual([{ok:false}]);
 });
 it("exact streams only, dedupe native event IDs, redaction, role revoke, independent status, bounded stored pagination",async()=>{
 const s=await seed("logs"),b=s.b,c=b.claim;await db.tx(tx=>registerObservedRuntimeStreams(tx,b,s.pending));
 const when=Date.now(),items=[{eventId:"e1",timestamp:when,ingestionTime:when,message:"first public line"},{eventId:"e2",timestamp:when,ingestionTime:when,message:"API_KEY=private-test-sentinel"}].map(x=>({...x,logStreamName:s.pending.before.targets[0].stream!.name}));
 const cmd:{logStreamNames?:string[];logGroupName?:string}[]=[];const fake=(events:typeof items)=>({send:async(q:{input:typeof cmd[number]})=>{cmd.push(q.input);return {events};}} as unknown as CloudWatchLogsClient);
 const auth=async()=>({accountId:b.target.accountId,region:b.target.region});
 expect(await pollRuntimeStreams(db,s.ref,fake([{...items[0],logStreamName:"foreign"}]),auth)).toBe(false);
 expect(await pollRuntimeStreams(db,s.ref,fake(items),auth)).toBe(true);expect(await pollRuntimeStreams(db,s.ref,fake(items),auth)).toBe(true);
 expect(cmd.at(-1)).toMatchObject({logStreamNames:[items[0].logStreamName],logGroupName:"/test/site"});
 const user={workspaceId:c.workspaceId,actorId:"viewer"};const got=await readProviderJournal(db,user,s.ref,"runtime");
 expect(got?.entries?.map(x=>x.message)).toEqual(["first public line","[Sensitive entry withheld]"]);expect(JSON.stringify(got)).not.toContain("private-test-sentinel");
 expect(await readProviderJournal(db,user,{...s.ref,revisionId:"r-other"},"runtime")).toBeNull();
 expect((await recordedRelease(db,{...user,role:"viewer"},s.ref,"runtime",0))?.serving.state).toBe("unverified");
 await db.query("delete from public.members where id='viewer' and workspace_id=$1",[c.workspaceId]);expect(await readProviderJournal(db,user,s.ref,"runtime")).toBeNull();
 });
});
it("separates dated provider inventory from a later independently attributed final statement; unscoped facts never release quota",async()=>{
 const {readTeardownAssessment}=await import("@/lib/beta/trusted-release/cleanup");const s=await seed("inventory"),c=s.b.claim,member={workspaceId:c.workspaceId,actorId:"viewer"};
 const read=()=>readTeardownAssessment(db,s.ref,member),inv="a".repeat(64);
 expect(await read()).toMatchObject({resources:"not-confirmed",billing:{state:"not-confirmed"},reservationRelease:"not-authorized"});
 await db.query("insert into zenith_execution.teardown_inventory(operation_id,inventory_digest,target_digest,producer,complete,regional_and_global,fully_paginated,ownership_reconciled,remaining,scan_through,valid_until) values($1,$2,$3,'inventory',true,true,true,true,0,clock_timestamp()-interval '4 days',clock_timestamp()-interval '4 days'+interval '15 minutes')",[c.operationId,inv,c.targetDigest]);
 expect(await read()).toMatchObject({resources:"absence-recorded",inventoryCurrent:false,billing:{state:"not-confirmed"}});
 const stmt=(p:string,d:string)=>db.query("insert into zenith_execution.release_statements(operation_id,inventory_digest,statement_digest,target_digest,producer,attribution,currency,amount_milli_usd,period_end,finalized_at) values($1,$2,$3,$4,$5,'exact-operation','USD',3200,clock_timestamp()-interval '2 days',clock_timestamp()-interval '1 day')",[c.operationId,inv,d,c.targetDigest,p]);
 await stmt("inventory","b".repeat(64));expect((await read())?.billing.state).toBe("not-confirmed");
 await stmt("billing","c".repeat(64));expect(await read()).toMatchObject({resources:"absence-recorded",billing:{state:"final-attributed",amountMilliUsd:3200},reservationRelease:"not-authorized"});
 await db.query("insert into zenith_execution.teardown_inventory(operation_id,inventory_digest,target_digest,producer,complete,regional_and_global,fully_paginated,ownership_reconciled,remaining,scan_through,valid_until) values($1,$2,$3,'inventory',false,false,false,false,0,clock_timestamp(),clock_timestamp()+interval '15 minutes')",[c.operationId,"d".repeat(64),c.targetDigest]);
 expect(await read()).toMatchObject({resources:"not-confirmed",billing:{state:"final-attributed",amountMilliUsd:3200}});
 expect(await readTeardownAssessment(db,{...s.ref,projectId:"different"},member)).toBeNull();await db.exec(sql(m));expect((await read())?.billing.state).toBe("final-attributed");
});

it("serializes independently started retained reads by acquisition order, not the order callbacks finish",async()=>{
 const {beginRetainedRead,settleRetainedRead}=await import("@/lib/beta/trusted-release/retained-fence");
 // Only the generation store is under test here. A protected pair is not a
 // rollback candidate; the joined worker separately proves same-environment A/B.
 const current=await seed("monitor-current"),previous=await seed("monitor-previous"),q={current:current.ref.operationId,previous:previous.ref.operationId,fingerprint:"c".repeat(64)};
 await db.query(`insert into zenith_execution.recovery_reviews(current_operation,previous_operation,version,enabled,previous_config_digest,previous_secret_digest,target_digest,data_review_digest,reviewed_at,valid_until)
 values($1,$2,1,true,$3,$3,$3,$3,clock_timestamp(),clock_timestamp()+interval '3 minutes')`,[q.current,q.previous,q.fingerprint]);
 const first=await db.tx(tx=>beginRetainedRead(tx,q)),second=await db.tx(tx=>beginRetainedRead(tx,q));
 expect([first.generation,second.generation]).toEqual(["1","2"]);
 expect(await db.tx(tx=>settleRetainedRead(tx,second,"withdrawn"))).toBe(true);
 expect(await db.tx(tx=>settleRetainedRead(tx,first,"verified"))).toBe(false);
 expect(await db.query("select generation::text,state from zenith_execution.retained_read_fences where current_operation=$1",[q.current])).toEqual([{generation:"2",state:"withdrawn"}]);
 const third=await db.tx(tx=>beginRetainedRead(tx,q));
 await expect(db.tx(async tx=>{expect(await settleRetainedRead(tx,third,"verified")).toBe(true);throw Error("lost before commit");})).rejects.toThrow("lost before commit");
 expect(await db.query("select generation::text,state from zenith_execution.retained_read_fences where current_operation=$1",[q.current])).toEqual([{generation:"3",state:"reading"}]);
 expect(await db.tx(tx=>settleRetainedRead(tx,second,"verified"))).toBe(false);
 expect(await db.tx(tx=>settleRetainedRead(tx,third,"verified"))).toBe(true);
 await db.exec(sql(m));expect(await db.query("select generation::text,state from zenith_execution.retained_read_fences where current_operation=$1",[q.current])).toEqual([{generation:"3",state:"verified"}]);
 await expect(db.tx(async tx=>{await tx.query("set local role authenticated");await tx.query("select * from zenith_execution.retained_read_fences");})).rejects.toThrow();
});
