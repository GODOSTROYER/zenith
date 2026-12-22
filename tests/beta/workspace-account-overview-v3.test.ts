/** Real GET middleware, scoped project resolver and isolated product data. Session and process-wide boot are fixtures; no worker or provider starts. */
import { afterEach,beforeEach,describe,expect,it,vi } from "vitest";
import {NextRequest} from "next/server";
import {tempDataDir} from "../_support/data-dir";
import type {RequestState} from "@/lib/server/request";
tempDataDir("zenith-account-recovery-v3-",{fast:true});
const {identity,demo}=vi.hoisted(()=>({identity:vi.fn(),demo:vi.fn()}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:async()=>{}}));
vi.mock("@/lib/server/actor",async imp=>({...await imp<object>(),resolveRequest:identity}));
vi.mock("@/lib/server/auth-mode",async imp=>({...await imp<object>(),demoAuthActive:demo}));
const {seed,ctx}=await import("../bridge/support");
const {db}=await import("@/lib/db/store");
const {GET}=await import("@/app/api/projects/[id]/cloud-account-overview/route");
function current(person="viewer"):RequestState {
  const workspace=db().workspaces[0],member=db().members.find(m=>m.id===person);
  return {user:{id:person,email:"secret-contact@fixture.invalid",name:"secret identity"},workspace,member};
}
const request=(key=ctx.projectId!,query="")=>GET(new NextRequest("http://localhost/api/projects/"+encodeURIComponent(key)+"/cloud-account-overview"+query),
  {params:Promise.resolve({id:key})});
describe("workspace account metadata recovery in project context",()=>{
 beforeEach(()=>{seed();demo.mockReset().mockReturnValue(false);identity.mockReset().mockImplementation(()=>current());});
 afterEach(()=>vi.unstubAllGlobals());
 it("returns only safe, dated counts for the authenticated viewer and project; cannot fetch AWS or mutate records",async()=>{
   const d=db();d.workspaces.push({...d.workspaces[0],id:"other",slug:"another",name:"unrelated"});
   d.projects.push({...d.projects[0],workspaceId:"other",id:"foreign"});
   d.connections[0].label="DO_NOT_DISCLOSE_123456789012";
   d.connections.push({...d.connections[0],id:"other-connection",workspaceId:"other"});
   const before=JSON.stringify([d.connections,d.projects,d.environments,d.deployments]);
   vi.stubGlobal("fetch",vi.fn(()=>{throw Error("Unexpected network request");}));
   const res=await request("bridge","?principal=viewer&workspace=bridge-ws&project=bridge-project");
   expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toBe("no-store");
   const wire=await res.text();expect(wire).not.toMatch(/DO_NOT_DISCLOSE|123456789012|other-connection|contact@fixture|secret identity|admin-a|grantedPermissions|workingManifest/);
   const body=JSON.parse(wire);expect(Object.keys(body).sort()).toEqual(["inventory","observedAt","principalId","projectId","role","workspaceId"]);
   expect(body).toMatchObject({projectId:ctx.projectId,workspaceId:ctx.workspaceId,principalId:"viewer",role:"viewer",inventory:{state:"known",savedAws:1}});
   expect(Number.isFinite(Date.parse(body.observedAt))).toBe(true);
   expect(before).toBe(JSON.stringify([d.connections,d.projects,d.environments,d.deployments]));
   expect(fetch).not.toHaveBeenCalled();
 });
 it("a missing, deleted or cross-scope actor/workspace/project and duplicate query do not echo identifiers",async()=>{
   db().workspaces.push({...db().workspaces[0],id:"another",slug:"another"});
   db().projects.push({...db().projects[0],id:"DO_NOT_DISCLOSE_foreign",workspaceId:"another"});
   for(const [id,qs] of [[ctx.projectId!,"?workspace=DO_NOT_DISCLOSE_ws"],[ctx.projectId!,"?principal=DO_NOT_DISCLOSE_person"],
     [ctx.projectId!,"?project=DO_NOT_DISCLOSE_project"],[ctx.projectId!,"?workspace=bridge-ws&workspace=bridge-ws"],
     ["DO_NOT_DISCLOSE_foreign",""],["DO_NOT_DISCLOSE_missing",""]]){
     const result=await request(id,qs);expect(result.status).toBe(404);
     expect(await result.json()).toEqual({error:{message:"Account information is unavailable in this scope."}});
   }
 });
 it("known signed-out or revoked membership gets 401/403 without a retry pretending to change cloud accounts",async()=>{
   identity.mockResolvedValue({workspace:db().workspaces[0],user:null});
   const out=await request();expect(out.status).toBe(401);expect(await out.text()).not.toMatch(/savedAws|secret-contact/);
   identity.mockImplementation(()=>({...current(),member:undefined}));
   const revoked=await request();expect(revoked.status).toBe(403);expect(await revoked.json()).toEqual({error:{message:"Workspace account access is unavailable."}});
   identity.mockImplementation(()=>{const s=current();return {...s,member:{...s.member,id:"wrong-person"}};});
   expect((await request()).status).toBe(403);
   identity.mockImplementation(()=>{const s=current();return {...s,member:{...s.member,workspaceId:"wrong-workspace"}};});
   expect((await request()).status).toBe(403);
 });
 it("a local rehearsal is explicit and never reports an authorized management role",async()=>{
   demo.mockReturnValue(true);identity.mockResolvedValue({workspace:db().workspaces[0],user:null});
   const result=await request(ctx.projectId,"?principal=local");expect(result.status).toBe(200);
   expect(await result.json()).toMatchObject({principalId:"local",role:null});
 });
});
