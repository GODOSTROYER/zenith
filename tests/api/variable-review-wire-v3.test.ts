/** Real authorized HTTP drawer response + local product records. Synthetic inert names; no external provider or account. */
import {NextRequest} from "next/server";
import {afterEach,beforeAll,beforeEach,describe,expect,it,vi} from "vitest";
import type {RequestState} from "@/lib/server/request";
import type {ActionPlan} from "@/lib/actions/core";
import {variableEffect} from "@/lib/view/draft-variable-plan";
import {tempDataDir} from "../_support/data-dir";
tempDataDir("zenith-variable-review-wire-",{fast:true});
process.env.ZENITH_SECRET_KEY=Buffer.alloc(32,0x73).toString("base64"); // synthetic local fixture only
const {identity}=vi.hoisted(()=>({identity:vi.fn()}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:async()=>{}}));
vi.mock("@/lib/server/actor",async imp=>({...await imp<object>(),resolveRequest:identity}));
vi.mock("@/lib/server/auth-mode",async imp=>({...await imp<object>(),demoAuthActive:()=>false}));
const {seed,ctx}=await import("../bridge/support");
const {db,q}=await import("@/lib/db/store");
await import("@/lib/actions/defs/system/env-vars");
await import("@/lib/actions/defs/system/secrets");
const {POST}=await import("@/app/api/actions/[actionId]/route");
const scope={projectId:ctx.projectId!}; const mark="DO_NOT_EXPOSE_THIS_FIXTURE",input={key:"CONFIG_KEY",serviceId:"web",value:null};
const entries=()=>q.project(ctx.projectId!)!.workingManifest.services[0].env;
async function request(actionId:string,mode:"plan"|"execute",payload:Record<string,unknown>,extra:Record<string,unknown>={}){
 const req=new NextRequest("http://localhost/api/actions/"+actionId,{method:"POST",headers:{"content-type":"application/json","origin":"http://localhost"},
 body:JSON.stringify({scope,input:payload,mode,presentation:"variable-review",...extra})});
 const res=await POST(req,{params:Promise.resolve({actionId})}); const data=await res.json();
 expect(JSON.stringify(data)).not.toContain(mark);
 return {status:res.status,plan:data.plan as ActionPlan|undefined,result:data.result as {ok:boolean;summary:string}|undefined};
}
// Bootstrap the real embedded policy schema outside a product-behavior timeout, as other real route suites do.
beforeAll(async()=>{const {platformDb}=await import("@/lib/controlplane/db");await platformDb();},120_000);
beforeEach(()=>{seed();entries().push({key:"CONFIG_KEY",value:mark},{key:"EXTERNAL",secretRef:"custom:"+mark});identity.mockReset().mockImplementation(():RequestState=>({workspace:db().workspaces[0],member:db().members.find(m=>m.id==="editor"),user:{id:"editor",name:"Editor",email:"editor@example.test"}})); });
afterEach(()=>vi.unstubAllEnvs());
describe("variable drawer safe transport and explicit action boundary",()=>{
 it("prints only the permitted plan facts and refuses raw/exact reference values for a stale type on both plan and execute",async()=>{
  const a="system.setEnvVar"; const first=await request(a,"plan",input);expect(first.plan?.summary).toBe("Remove draft variable CONFIG_KEY");const effect=variableEffect(first.plan!,a,input);expect(effect).toBeTruthy();
  entries()[0]={key:"CONFIG_KEY",secretRef:"other:"+mark};
  for(const value of [null,"anything"]){const result=await request(a,"plan",{...input,value});expect(result.plan?.blocked).toBeTruthy();expect(result.plan?.variableReview).toBeUndefined();}
  const stale=await request(a,"execute",input,{expectedVariableEffect:effect});expect(stale.result?.ok).toBe(false);expect(entries()[0].secretRef).toContain(mark);
 });
 it("requires explicit consequences before writing, distinguishes external removal and returns a minimal receipt without a reference",async()=>{
   const a="system.removeSecret", intent={key:"EXTERNAL",serviceId:"web"}, before=entries().length;
   const plan=(await request(a,"plan",intent)).plan!;expect(plan.blocked).toBeUndefined();expect(plan.details.join(" ")).toContain("untouched");
   expect((await request(a,"execute",intent)).status).toBe(409);expect(entries().length).toBe(before);
   expect((await request(a,"execute",intent,{expectedVariableEffect:"other"})).result?.ok).toBe(false);expect(entries().length).toBe(before);
   expect((await request(a,"execute",intent,{expectedVariableEffect:variableEffect(plan,a,intent)})).result).toEqual({ok:true,summary:"Configuration change applied."});expect(entries().some(e=>e.key==="EXTERNAL")).toBe(false);
 });
 it("invalidates a rebound reference even when the key, service, type and external consequence are unchanged",async()=>{
   const id="system.removeSecret",i={serviceId:"web",key:"EXTERNAL"};
   const approved=(await request(id,"plan",i)).plan!;const effect=variableEffect(approved,id,i);
   expect(approved.variableReview?.draftVersion).toBeTruthy();expect(effect).not.toContain(mark);
   entries()[1]={key:"EXTERNAL",secretRef:"other:"+mark+"-new"};
   expect((await request(id,"execute",i,{expectedVariableEffect:effect})).result?.ok).toBe(false);
   expect(entries()[1].secretRef).toBe("other:"+mark+"-new");
 });
 it("rejects an independently rotated synthetic store version even if the draft itself was not edited",async()=>{
   // Use ordinary existing store interfaces for a synthetic local fixture. No external credentials or writes.
   const {putSecretAsync}=await import("@/lib/secrets");
   const ref="vault:"+mark;entries()[1]={key:"EXTERNAL",secretRef:ref};await putSecretAsync(ctx.workspaceId,ref,"fixture-one","unit-test");
   const id="system.removeSecret",i={serviceId:"web",key:"EXTERNAL"},approved=(await request(id,"plan",i)).plan!,snapshot=variableEffect(approved,id,i);
   expect(approved.variableReview?.stored).toBe("deleted");expect(approved.variableReview?.storedVersion).toBe(1);
   await putSecretAsync(ctx.workspaceId,ref,"fixture-two","unit-test");
   const fresh=(await request(id,"plan",i)).plan!;expect(fresh.variableReview?.draftVersion).toBe(approved.variableReview?.draftVersion);expect(fresh.variableReview?.storedVersion).toBe(2);
   expect((await request(id,"execute",i,{expectedVariableEffect:snapshot})).result?.ok).toBe(false);expect(entries()[1].secretRef).toBe(ref);
 });
 it("rejects explicit locator overrides on the keyed drawer and never plans or removes ambiguous duplicate entries",async()=>{
   const a="system.removeSecret",i={serviceId:"web",key:"EXTERNAL"};
   expect((await request(a,"plan",{...i,secretRef:"other:"+mark})).status).toBe(400);
   entries().push({key:"EXTERNAL",secretRef:"dup:"+mark});
   const ambiguous=await request(a,"plan",i);expect(ambiguous.plan?.blocked).toBeTruthy();expect(ambiguous.plan?.variableReview).toBeUndefined();expect(entries().filter(e=>e.key==="EXTERNAL")).toHaveLength(2);
 });
 it("preserves the role gate and never falls back to a generic execute for an invalid drawer action",async()=>{
   identity.mockImplementation(():RequestState=>({workspace:db().workspaces[0],member:db().members.find(m=>m.id==="viewer"),user:{id:"viewer",name:mark,email:"viewer@example.test"}}));
   const denied=await request("system.setEnvVar","plan",input);expect(denied.plan?.blocked).toBeTruthy();expect(denied.plan?.variableReview).toBeUndefined();
   expect((await request("system.setEnvVar","execute",input,{expectedVariableEffect:"made-up"})).result?.ok).toBe(false);
   expect(entries()[0].value).toBe(mark);
 });
});
