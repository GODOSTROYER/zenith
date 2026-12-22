import {beforeEach,afterEach,describe,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
import {tempDataDir} from "../_support/data-dir";
import type {RequestState} from "@/lib/server/request";
import type {AlertRule,AlertEvent} from "@/lib/domain/types";
import {classifyAlertRecords,type OverviewAlertWire} from "@/lib/view/overview-alert-records";
tempDataDir("zenith-overview-alert-records-",{fast:true});
const {identity,demo}=vi.hoisted(()=>({identity:vi.fn(),demo:vi.fn()}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:async()=>{}}));
vi.mock("@/lib/server/actor",async imp=>({...await imp<object>(),resolveRequest:identity}));
vi.mock("@/lib/server/auth-mode",async imp=>({...await imp<object>(),demoAuthActive:demo}));
const {seed,ctx,workflowDeployment}=await import("../bridge/support");
const {db}=await import("@/lib/db/store");
const {evaluateProject}=await import("@/lib/alerts");
const {GET}=await import("@/app/api/projects/[id]/overview-alert-records/route");
function current(person="viewer"):RequestState{
  const workspace=db().workspaces[0],member=db().members.find(m=>m.id===person);
  return {user:{id:person,email:"contact@fixture.invalid",name:"PRIVATE_OPERATOR"},workspace,member};
}
const scope=()=>({principalId:"viewer",workspaceId:ctx.workspaceId!,projectId:ctx.projectId!,environmentId:db().environments.find(e=>e.projectId===ctx.projectId)!.id});
function scopedGet(query?:URLSearchParams,id?:string){const s=scope();id??=s.projectId;return GET(new NextRequest("http://localhost/api/projects/"+encodeURIComponent(id)+"/overview-alert-records?"+
  (query??new URLSearchParams({workspace:s.workspaceId,principal:s.principalId,env:s.environmentId}))),{params:Promise.resolve({id})});}
function enabled(kind:AlertRule["kind"]="budget_exceeded"){
 const s=scope();const rule:AlertRule={id:"test-rule-"+crypto.randomUUID(),projectId:s.projectId,environmentId:s.environmentId,kind,threshold:85,enabled:true,
 createdAt:new Date(Date.now()-300_000).toISOString(),createdBy:{id:"fake",name:"DO_NOT_DISCLOSE_LAST_USER",type:"user"}};
 db().alertRules.push(rule);return rule;
}
beforeEach(()=>{seed();db().alertRules=[];db().alertEvents=[];demo.mockReset().mockReturnValue(false);identity.mockReset().mockImplementation(()=>current());
 vi.stubGlobal("fetch",vi.fn(()=>{throw Error("LOCAL FIXTURE ONLY");}));});
afterEach(()=>vi.unstubAllGlobals());
describe("Overview scoped alert record read",()=>{
 it("does not evaluate on GET; neither no rules nor an unobserved rule can manufacture a clean result",async()=>{
   const before=JSON.stringify([db().alertEvents,db().alertOutbox]);const first=await scopedGet();expect(first.status).toBe(200);
   expect(first.headers.get("cache-control")).toBe("no-store");expect(await first.json()).toMatchObject({...scope(),evaluatedAt:null,openCount:null,simulatedCount:null,inputKind:null});
   enabled();expect(await (await scopedGet()).json()).toMatchObject({evaluatedAt:null,openCount:null});expect(JSON.stringify([db().alertEvents,db().alertOutbox])).toBe(before);
   expect(fetch).not.toHaveBeenCalled();
 });
 it("reports a known zero only after the already-existing actual evaluator ran for this environment; rule edits invalidate the receipt",async()=>{
   const r=enabled(),at=Date.now()-2000;
   evaluateProject(ctx.projectId!,at);
   const b=await (await scopedGet()).json() as OverviewAlertWire;expect(b).toMatchObject({...scope(),evaluatedAt:new Date(at).toISOString(),openCount:0,simulatedCount:0,inputKind:"simulated"});
   expect(classifyAlertRecords(b,scope(),at+59_999)).toMatchObject({state:"evaluated",openCount:0,inputKind:"simulated"});
   expect(classifyAlertRecords(b,scope(),at+60_000)).toMatchObject({state:"stale",evaluatedAt:b.evaluatedAt});
   r.threshold=77;expect(await (await scopedGet()).json()).toMatchObject({evaluatedAt:null,openCount:null});
   r.enabled=false;expect(await (await scopedGet()).json()).toMatchObject({evaluatedAt:null,openCount:null});expect(fetch).not.toHaveBeenCalled();
 });
 it("reports an open recorded deployment alert alongside a generated budget input without delivering anything from the Overview GET",async()=>{
   enabled("deploy_failed");enabled("budget_exceeded");workflowDeployment("failed");evaluateProject(ctx.projectId!);
   const d=db(),before=JSON.stringify([d.alertOutbox,d.alertEvents,d.deployments]);const b=await (await scopedGet()).json() as OverviewAlertWire;
   expect(b).toMatchObject({openCount:1,simulatedCount:0,inputKind:"mixed"});expect(classifyAlertRecords(b,scope(),Date.now())).toMatchObject({state:"evaluated",openCount:1,inputKind:"mixed"});
   const entry=d.alertEvents.find(e=>!e.resolvedAt)!;entry.resolvedAt=new Date().toISOString();
   expect(await (await scopedGet()).json()).toMatchObject({evaluatedAt:null,openCount:null});
   delete entry.resolvedAt;expect(JSON.stringify([d.alertOutbox,d.alertEvents,d.deployments])).toBe(before);expect(fetch).not.toHaveBeenCalled();
 });
 it("uses scoped resolved IDs only; never window-dresses raw text, arbitrary links or a sibling incident",async()=>{
   const s=scope(),r=enabled(),now=Date.now();const event=(id:string,env=s.environmentId):AlertEvent=>({id,ruleId:r.id,
    projectId:s.projectId,environmentId:env,simulated:true,firedAt:new Date(now-5000).toISOString(),resolvedAt:new Date(now-1000).toISOString(),
    severity:"high",summary:"PRIVATE_ERROR",detail:"https://example.invalid/private",resolvedReason:"DO_NOT_DISCLOSE_ACCOUNT_123456789012"});
   db().alertEvents.push(event("safe-alert"),event("other-alert","other-env"),event("AKIA1234567890123456"));
   const before=JSON.stringify(db().alertEvents);const res=await scopedGet();const wire=await res.text();expect(wire).not.toMatch(/PRIVATE_ERROR|example.invalid|DO_NOT_DISCLOSE|other-alert|AKIA|contact@fixture|alertOutbox|deliveries/);
   const body=JSON.parse(wire) as OverviewAlertWire;expect(body).toMatchObject({notice:{id:"safe-alert",simulated:true},openCount:null});
   expect(classifyAlertRecords(body,s,now+86_400_000).notice).toBeUndefined();
   expect(classifyAlertRecords(body,s,now+100).notice?.body).toBe("An alert was recorded as closed in this environment.");
   expect(JSON.stringify(db().alertEvents)).toBe(before);expect(fetch).not.toHaveBeenCalled();
 });
 it("fails closed on wrong actor/workspace/foreign environment, duplicated selectors and absent membership",async()=>{
   const s=scope(),base={workspace:s.workspaceId,principal:s.principalId,env:s.environmentId};
   for(const q of [new URLSearchParams({...base,principal:"unknown"}),new URLSearchParams({...base,workspace:"other"}),new URLSearchParams({...base,env:"foreign"}),new URLSearchParams("env="+s.environmentId+"&env=other&workspace="+s.workspaceId+"&principal=viewer")]){
     const res=await scopedGet(q);expect(res.status).toBe(404);expect(await res.text()).not.toMatch(/unknown|foreign|other/);
   }
   identity.mockImplementation(()=>({...current(),member:undefined}));expect((await scopedGet()).status).toBe(403);expect(fetch).not.toHaveBeenCalled();
 });
 it("rejects malformed receipts, cross-scope cached counts and a future observation, and never echoes server messages",()=>{
   const s=scope(),now=Date.now(),stamp=new Date(now).toISOString(),b:OverviewAlertWire={...s,evaluatedAt:stamp,observedAt:stamp,openCount:2,simulatedCount:1,inputKind:"mixed"};
   expect(classifyAlertRecords(b,s,now)).toMatchObject({state:"evaluated",openCount:2,simulatedCount:1});
   for(const bad of [{principalId:"other"},{environmentId:"other"},{simulatedCount:5},{openCount:-1},{evaluatedAt:"invalid"},{observedAt:"2099-01-01T00:00:00.000Z"},{inputKind:"DANGEROUS_DIAGNOSTIC"}]){
     expect(classifyAlertRecords({...b,...bad} as OverviewAlertWire,s,now)).toEqual({state:"unavailable"});
   }
 });
});
