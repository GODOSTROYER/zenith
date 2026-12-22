/** Exact run metadata through the real local snapshot and history read. Synthetic product DB/session only. */
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
import {tempDataDir} from "../_support/data-dir";
import type {RequestedDeploymentPlacement} from "@/lib/domain/types";
import {attemptRequestedTarget,currentConfiguredTarget,snapshotRequestedPlacement} from "@/lib/view/recorded-deployment-target";
tempDataDir("zenith-attempt-target-",{fast:true});
const {identity}=vi.hoisted(()=>({identity:vi.fn()}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:async()=>{}}));
vi.mock("@/lib/server/actor",async imp=>({...await imp<object>(),resolveRequest:identity}));
const {seed,ctx,workflowDeployment}=await import("../bridge/support");
const {db}=await import("@/lib/db/store");
const {GET:single}=await import("@/app/api/deployments/[id]/route");
const {GET:page}=await import("@/app/api/environments/[id]/deployments/route");
const [w,p,e]=[ctx.workspaceId,ctx.projectId!,ctx.environmentId!];
const req=(id:string)=>single(new NextRequest("http://localhost/api/deployments/"+id),{params:Promise.resolve({id})});
const list=(env=e,suffix="")=>page(new NextRequest("http://localhost/api/environments/"+env+"/deployments"+suffix),{params:Promise.resolve({id:env})});
beforeEach(()=>{seed();identity.mockReset().mockImplementation(()=>({workspace:db().workspaces[0],member:db().members.find(m=>m.id==="viewer"),user:{id:"viewer",name:"A",email:"viewer@fixture.invalid"}}));vi.stubGlobal("fetch",vi.fn(()=>{throw Error("LOCAL FIXTURE ONLY");}));});
afterEach(()=>vi.unstubAllGlobals());
function fixture(){
 const d=db(),env=d.environments[0],r=workflowDeployment("failed"),c=d.connections[0];
 c.label="Studio account 123456789012";
 const receipt=snapshotRequestedPlacement(r,w,d.projects[0],env,d.revisions[0],d.connections)!;
 Object.assign(r,{requestedPlacement:{...receipt,roleArn:"PRIVATE_ROLE",url:"https://private.invalid/token",serviceId:"private-service-abc"}});
 const retry={...r,id:"retry-attempt-2",status:"cancelled" as const};d.deployments.push(retry);
 return {d,env,r,c,receipt,retry};
}
describe("requested target is tied to one deployment, not a revision or current account",()=>{
 it("returns an allowlisted historical request on direct and history GET and never inherits it across a same-revision retry or a new current account",async()=>{
   const {d,env,r,c,receipt,retry}=fixture();c.label="Renamed after failure";d.connections.push({...c,id:"new-conn",label:"Current AWS"});env.connectionId="new-conn";env.region="ap-south-1";
   const direct=await req(r.id);expect(direct.status).toBe(200);expect(direct.headers.get("cache-control")).toBe("no-store");const b=await direct.json();
   expect(b.scope).toEqual({workspaceId:w,projectId:p,environmentId:e,deploymentId:r.id});expect(b.deployment.requestedPlacement).toEqual(receipt);
   expect(attemptRequestedTarget(b.deployment,w,p,e)).toEqual({state:"recorded",label:"Studio account •••• 9012",provider:"AWS",region:"us-east-1"});
   expect(currentConfiguredTarget({workspaceId:w,projectId:p,environmentId:e,environment:env,connections:d.connections})).toEqual({state:"recorded",label:"Current AWS",provider:"AWS",region:"ap-south-1"});
   const historyRes=await list();const wire=await historyRes.text();expect(wire).not.toMatch(/123456789012|PRIVATE_ROLE|private.invalid|private-service-abc|Current AWS|Renamed after failure/);
   const all=JSON.parse(wire);expect(all.scope).toEqual({workspaceId:w,projectId:p,environmentId:e});expect(all.deployments.find((v:{id:string})=>v.id===retry.id)).not.toHaveProperty("requestedPlacement");
   expect(await (await req(retry.id)).json()).toMatchObject({scope:{deploymentId:retry.id},deployment:{id:retry.id}});
   const selected=(await (await req(retry.id)).json()).deployment;expect(selected.requestedPlacement).toBeUndefined();expect(attemptRequestedTarget(selected,w,p,e)).toEqual({state:"unavailable"});
   const filter=await (await list(e,"?recorded=bridge-r1&limit=1")).json();expect(filter.scope).toEqual({workspaceId:w,projectId:p,environmentId:e,revisionId:null});expect(filter.deployments).toEqual([]);expect(fetch).not.toHaveBeenCalled();
 });
 it("never manufactures a placement from a view, current config, wrong workspace, mismatched ref or untrusted region/ID; obscures account and service shapes on the wire",async()=>{
   const {r,receipt,env,d}=fixture();
   for(const [field,value] of [["workspaceId","foreign"],["projectId","elsewhere"],["environmentId","another"],["revisionId","new-ref"],
     ["deploymentId","retry-attempt-2"],["targetRecordId","github_pat_scoped_example"],["region","token-sample"],["region","not-a-real-region"]]){
     Object.assign(r,{requestedPlacement:{...receipt,[field]:value}});const payload=await (await req(r.id)).json();
     expect(payload.deployment).not.toHaveProperty("requestedPlacement");expect(attemptRequestedTarget(r,w,p,e)).toEqual({state:"unavailable"});
   }
   for(const label of ["https://old.private.invalid/foo","arn:aws:test","service-upper42","credential=opaque","sk_test_secret_idstring"]){
     Object.assign(r,{requestedPlacement:{...receipt,label} as RequestedDeploymentPlacement});const payload=await (await req(r.id)).json();
     expect(payload.deployment.requestedPlacement.label).toBe("AWS");expect(attemptRequestedTarget(r,w,p,e)).toMatchObject({label:"AWS"});
   }
   expect(attemptRequestedTarget(r,w,p,"wrong-env")).toEqual({state:"unavailable"});
   expect(currentConfiguredTarget({workspaceId:"foreign",projectId:p,environmentId:e,environment:env,connections:d.connections})).toEqual({state:"unavailable"});
   expect(currentConfiguredTarget({workspaceId:w,projectId:p,environmentId:e,environment:env,connections:[...d.connections,d.connections[0]]})).toEqual({state:"unavailable"});
   expect(fetch).not.toHaveBeenCalled();
 });
 it("keeps legacy missing receipts missing and preserves tenant separation even with identical revision metadata",async()=>{
   const {r,d}=fixture();Object.assign(r,{requestedPlacement:undefined});const legacy=(await (await req(r.id)).json()).deployment;expect(legacy.requestedPlacement).toBeUndefined();
   d.projects.push({...d.projects[0],id:"foreign-project",workspaceId:"foreign-workspace"});d.environments.push({...d.environments[0],id:"foreign-env",projectId:"foreign-project"});
   d.deployments.push({...r,id:"foreign-run",projectId:"foreign-project",environmentId:"foreign-env"});
   expect((await req("foreign-run")).status).toBe(404);expect((await list("foreign-env")).status).toBe(404);expect(fetch).not.toHaveBeenCalled();
 });
});
