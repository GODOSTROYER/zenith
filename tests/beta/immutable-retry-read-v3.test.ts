/** Real request wrapper/store/role/diff; test-owned local records only. No boot, engine, provider, network or mutation. */
import {NextRequest} from "next/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {tempDataDir} from "../_support/data-dir";
import type {Deployment,AnyManifest} from "@/lib/domain/types";
tempDataDir("zenith-immutable-retry-passive-",{fast:true});
const {identity,demo,readCold,boot}=vi.hoisted(()=>({identity:vi.fn(),demo:vi.fn(),readCold:vi.fn(),boot:vi.fn(()=>{throw Error("Unexpected runtime boot");})}));
vi.mock("@/lib/server/actor",async imp=>({...await imp<object>(),resolveRequest:identity}));
vi.mock("@/lib/server/auth-mode",async imp=>({...await imp<object>(),demoAuthActive:demo}));
vi.mock("@/lib/db/store",async imp=>({...await imp<object>(),revisionManifestAsync:readCold}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:boot}));
const {GET}=await import("@/app/api/deployments/[id]/retry-eligibility/route");
const {snapshotRequestedPlacement}=await import("@/lib/view/recorded-deployment-target");
const {seed,manifest,ctx}=await import("../bridge/support");
const {db}=await import("@/lib/db/store");
const {revisionManifestAsync:actualCold}=await vi.importActual<typeof import("@/lib/db/store")>("@/lib/db/store");
const project=ctx.projectId!,env=ctx.environmentId!,workspace=ctx.workspaceId,revision="bridge-r1",id="selected-run";
let principal="editor";
const current=()=>{const d=db(),member=d.members.find(m=>m.id===principal);return {workspace:d.workspaces[0],user:principal?{id:principal,email:"PRIVATE_CONTACT",name:"PRIVATE_NAME"}:null,member};};
const request=(fields:Record<string,string>={},suffix="")=>GET(new NextRequest(`http://local.test/api/deployments/${id}/retry-eligibility?`+
 new URLSearchParams({workspace,principal,project,env,revision,...fields})+suffix),{params:Promise.resolve({id})});
beforeEach(()=>{
 seed("sandbox");principal="editor";const d=db(),e=d.environments[0],r=d.revisions[0];
 const run:Deployment={id,projectId:project,environmentId:env,revisionId:revision,status:"failed",steps:[],outputs:[],actor:ctx.actor,
   error:"PRIVATE_PROVIDER_ERROR",estCostDeltaUsd:0,changeSummary:"PRIVATE_SUMMARY",createdAt:"2026-01-15T11:00:00.000Z"};
 d.deployments.push({...run,requestedPlacement:snapshotRequestedPlacement(run,workspace,d.projects[0],e,r,d.connections)});
 d.projects[0].workingManifest.services[0].env=[{key:"TOKEN",value:"PRIVATE_DRAFT"}];r.manifest.services[0].env=[{key:"VAR",value:"PRIVATE_RELEASE"}];
 identity.mockReset().mockImplementation(current);demo.mockReset().mockReturnValue(false);readCold.mockReset().mockImplementation(actualCold);boot.mockClear();
 vi.stubGlobal("fetch",vi.fn(()=>{throw Error("Unexpected network");}));
});
afterEach(()=>{expect(boot).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();vi.unstubAllGlobals();});
describe("immutable retry eligibility read",()=>{
 it("admits only exact saved Sandbox data and emits a scoped 30-second dated decision, never a plan or body",async()=>{
  const before=JSON.stringify(db());const res=await request(),body=await res.json();
  expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("no-store");expect(Object.keys(body).sort()).toEqual(["approvalRequired","checkedAt","code","scope","validUntil"]);
  expect(body).toMatchObject({scope:{deploymentId:id,projectId:project,environmentId:env,revisionId:revision,principalId:principal,workspaceId:workspace,role:"editor"},code:"eligible",approvalRequired:false});
  expect(Date.parse(body.validUntil)-Date.parse(body.checkedAt)).toBe(30_000);expect(JSON.stringify(body)).not.toMatch(/PRIVATE_|manifest|steps|connection|fix|warning/i);
  expect(readCold).toHaveBeenCalledTimes(1);expect(JSON.stringify(db())).toBe(before);
 });
 it("refuses a signed-out user, removed member or crossed/duplicate selector before touching immutable snapshots",async()=>{
  for(const [key,value] of Object.entries({workspace:"foreign",principal:"owner",project:"other",env:"other",revision:"different"})){
   const r=await request({[key]:value});expect(r.status).toBe(404);expect(await r.json()).toEqual({error:{message:"Retry check unavailable."}});}
  expect((await request({},"&env="+env)).status).toBe(404);db().members=db().members.filter(m=>m.id!==principal);
  expect((await request()).status).toBe(403);principal="";expect((await request({principal:"local"})).status).toBe(401);expect(readCold).not.toHaveBeenCalled();
 });
 it("returns finite refusals before snapshot reads for a viewer or held real provider",async()=>{
  principal="viewer";expect(await (await request()).json()).toMatchObject({code:"editor-required",scope:{role:"viewer"}});
  principal="editor";db().connections[0].provider="aws";const body=await (await request()).json();expect(body.code).toBe("unsupported-target");expect(body.approvalRequired).toBeUndefined();expect(readCold).not.toHaveBeenCalled();
 });
 it("holds missing, unsupported and invalid selected snapshots without leaking their contents",async()=>{
  readCold.mockResolvedValueOnce(undefined);expect((await (await request()).json()).code).toBe("revision-unavailable");
  readCold.mockResolvedValueOnce({...manifest(),version:2,constraints:{}});expect((await (await request()).json()).code).toBe("revision-unsupported");
  const invalid=manifest();invalid.services.push({...invalid.services[0]});readCold.mockResolvedValueOnce(invalid);expect((await (await request()).json()).code).toBe("revision-invalid");
 });
 it("rechecks actor, immutable target and policy after a delayed revision read",async()=>{
  async function pending(change:()=>void){let done!:(v:AnyManifest)=>void;readCold.mockClear().mockImplementationOnce(()=>new Promise<AnyManifest>(r=>{done=r;}));const reply=request();
    await vi.waitFor(()=>expect(readCold).toHaveBeenCalledTimes(1));change();done(manifest());return await reply;}
  expect((await(await pending(()=>{db().environments[0].policies.approvalRequired=true;})).json()).code).toBe("review-changed");
  expect((await(await pending(()=>{db().environments[0].connectionGeneration=2;})).json()).code).toBe("review-changed");
  expect((await pending(()=>{db().members.splice(db().members.findIndex(x=>x.id===principal),1);})).status).toBe(403);
 });
 it("never fetches an unscoped or missing applied baseline or offers a protected stateful deletion",async()=>{
  const d=db(),e=d.environments[0],run=d.deployments[0];e.deployedRevisionId="prev";run.previousRevisionId="prev";
  expect((await (await request()).json()).code).toBe("baseline-unavailable");expect(readCold).not.toHaveBeenCalled();
  const prev=manifest();prev.resources.push({id:"store",name:"private-store",kind:"postgres",ownership:"managed",size:"small",config:{}});
  d.revisions.push({...d.revisions[0],id:"prev",number:2,manifest:prev});const r=await (await request()).json();expect(r.code).toBe("stateful-deletion");expect(JSON.stringify(r)).not.toMatch(/private-store|PRIVATE_|postgres/);
 });
});
describe("execution uses the same predicates after the user's explicit confirmation",()=>{
 it("pins the UI's expected revision in plan and execute; no substitution, inspection, or engine wake",async()=>{
  const {getAction}=await import("@/lib/actions/core");await import("@/lib/actions/defs/deploy-retry");
  const action=getAction("deploy.retry"),input={deploymentId:id,expectedRevisionId:"different-revision"};
  expect((await action.plan(ctx,input)).blocked).toMatch(/changed/);expect((await action.execute(ctx,input)).ok).toBe(false);
  expect(readCold).not.toHaveBeenCalled();expect(db().deployments).toHaveLength(1);
 });
 it("refuses a replaced attempt after the engine is loaded and before it claims any work",async()=>{
  const {getAction}=await import("@/lib/actions/core");await import("@/lib/actions/defs/deploy-retry");
  const handle=await import("@/lib/actions/defs/_engine");const start=vi.fn(()=>{throw Error("Must not dispatch");});
  const engine=vi.spyOn(handle,"getEngine").mockImplementationOnce(async()=>{db().deployments=[];return {start} as unknown as Awaited<ReturnType<typeof handle.getEngine>>;});
  try {const r=await getAction("deploy.retry").execute(ctx,{deploymentId:id,expectedRevisionId:revision});
   expect(r.ok).toBe(false);expect(engine).toHaveBeenCalledOnce();expect(start).not.toHaveBeenCalled();
  } finally {engine.mockRestore();}
 });
});
it("never silently drops an approved separate approval or substitutes a production/non-production type-to-confirm",async()=>{
 const {getAction}=await import("@/lib/actions/core");await import("@/lib/actions/defs/deploy-retry");const a=getAction("deploy.retry"),e=db().environments[0];
 e.policies.approvalRequired=true;const original={deploymentId:id,expectedRevisionId:revision,expectedApprovalRequired:true,expectedProduction:false};
 expect((await a.plan(ctx,original)).blocked).toBeUndefined();e.policies.approvalRequired=false;
 expect((await a.plan(ctx,original)).blocked).toMatch(/changed/);expect((await a.execute(ctx,original)).ok).toBe(false);
 e.policies.approvalRequired=true;e.class="production";expect((await a.plan(ctx,original)).blocked).toMatch(/changed/);expect((await a.execute(ctx,original)).ok).toBe(false);
 expect(db().deployments).toHaveLength(1);
});
