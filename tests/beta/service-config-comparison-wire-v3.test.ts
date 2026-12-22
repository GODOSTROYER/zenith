/** Local cookie-identity fixture, real request middleware + product scope + cold revision read. No live cloud or writes from the GET. */
import {NextRequest} from "next/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import type {RequestState} from "@/lib/server/request";
import type {AnyManifest} from "@/lib/domain/types";
import {tempDataDir} from "../_support/data-dir";
tempDataDir("zenith-service-config-wire-", {fast:true});
const {identity,demo,readCold}=vi.hoisted(()=>({identity:vi.fn(),demo:vi.fn(),readCold:vi.fn()}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:async()=>{}}));
vi.mock("@/lib/server/actor",async imp=>({...await imp<object>(),resolveRequest:identity}));
vi.mock("@/lib/server/auth-mode",async imp=>({...await imp<object>(),demoAuthActive:demo}));
vi.mock("@/lib/db/store",async imp=>({...await imp<object>(),revisionManifestAsync:readCold}));
const {seed,manifest,ctx}=await import("../bridge/support");
const {db,resetDb}=await import("@/lib/db/store");
const {revisionManifestAsync:actualCold} = await vi.importActual<typeof import("@/lib/db/store")>("@/lib/db/store");
const {GET}=await import("@/app/api/projects/[id]/service-config-comparison/route");
const p=ctx.projectId!, e=ctx.environmentId!, ws=ctx.workspaceId, rev="bridge-r1";
function current():RequestState { const d=db(),member=d.members.find(m=>m.id==="viewer");return {user:{id:"viewer",name:"PRIVATE_PERSON",email:"private@fixture.invalid"},workspace:d.workspaces[0],member}; }
type Values = {environmentId:string;serviceId:string;revisionId:string;workspaceId:string;principalId:string};
const request=(values:Partial<Values>={},projectId=p,other="")=>{
 const query=new URLSearchParams({environmentId:e,serviceId:"web",revisionId:rev,workspaceId:ws,principalId:"viewer",...values});
 return GET(new NextRequest("http://localhost/api/projects/"+encodeURIComponent(projectId)+"/service-config-comparison?"+query+other),{params:Promise.resolve({id:projectId})});
};
beforeEach(()=>{
 seed();const d=db(),draft=manifest(),historic=manifest();
 draft.services[0].env=[{key:"COMMON",value:"PRIVATE_LITERAL_CURRENT"},{key:"ADDED",secretRef:"PRIVATE_REFERENCE_CURRENT"}];
 historic.services[0].env=[{key:"COMMON",value:"PRIVATE_LITERAL_ARCHIVED"},{key:"REMOVED",secretRef:"PRIVATE_REFERENCE_ARCHIVED"}];
 historic.services.push({...historic.services[0],id:"elsewhere",name:"SIBLING_SERVICE",env:[{key:"SIBLING_SENSITIVE_KEY",value:"PRIVATE_ELSEWHERE"}]});
 resetDb({...d,projects:d.projects.map(x=>({...x,workingManifest:draft})),environments:d.environments.map(x=>({...x,deployedRevisionId:rev})),revisions:d.revisions.map(x=>({...x,manifest:historic}))});
 identity.mockReset().mockImplementation(current);demo.mockReset().mockReturnValue(false);
 readCold.mockReset().mockImplementation(actualCold);
});
afterEach(()=>vi.unstubAllGlobals());
describe("recorded config comparison, names-only transport",()=>{
 it("returns only the selected authorized viewer/project/service/revision and named typed changes, never literal/ref values or sibling manifest contents",async()=>{
  vi.stubGlobal("fetch",vi.fn(()=>{throw Error("Unexpected network");}));
  const before=JSON.stringify([db().projects,db().environments,db().deployments]);const response=await request();expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("no-store");
  const wire=await response.text();expect(wire).not.toMatch(/PRIVATE_|SIBLING_|workingManifest|private@|example\/web|secretRef|outputs|region/);
  const data=JSON.parse(wire);expect(Object.keys(data).sort()).toEqual(["comparison","environmentId","principalId","projectId","revisionId","serviceId","workspaceId"]);
  expect(data).toMatchObject({projectId:p,workspaceId:ws,serviceId:"web",revisionId:rev,principalId:"viewer",comparison:{kind:"compared",number:1,added:1,changed:1,removed:1}});
  expect(data.comparison.changes).toEqual(expect.arrayContaining([{key:"COMMON",operation:"changed",before:"variable",after:"variable"},{key:"ADDED",operation:"added",after:"secret-reference"},{key:"REMOVED",operation:"removed",before:"secret-reference"}]));
  expect(readCold).toHaveBeenCalledTimes(1);expect(readCold).toHaveBeenCalledWith(rev);expect(before).toBe(JSON.stringify([db().projects,db().environments,db().deployments]));
 });
 it("does not resolve a historic manifest for foreign/missing scope, missing selected service, ambiguous query, or a stale baseline",async()=>{
  const d=db();d.workspaces.push({...d.workspaces[0],id:"other"});d.projects.push({...d.projects[0],id:"other-p",workspaceId:"other"});
  for(const x of [await request({}, "other-p"),await request({}, "nonexistent"),await request({environmentId:"other-env"}),await request({serviceId:"PRIVATE_MISSING"}),await request({workspaceId:"other"}),await request({principalId:"other-person"}),await request({},p,"&revisionId="+rev)]){
   expect(x.status).toBe(404);expect(await x.json()).toEqual({error:{message:"Comparison unavailable."}});
  }
  expect((await request({revisionId:"changed"})).status).toBe(409);expect(readCold).not.toHaveBeenCalled();
 });
 it("denies guests/revoked memberships; accepts explicit local demo only, and never lets supplied principal grant a session",async()=>{
  identity.mockImplementation(()=>({workspace:db().workspaces[0],user:null}));expect((await request()).status).toBe(401);
  identity.mockImplementation(()=>({...current(),member:undefined}));expect((await request()).status).toBe(403);
  identity.mockImplementation(()=>({...current(),member:{...current().member!,workspaceId:"other"}}));expect((await request()).status).toBe(403);
  expect(readCold).not.toHaveBeenCalled();identity.mockImplementation(()=>({workspace:db().workspaces[0],user:null}));demo.mockReturnValue(true);
  expect((await (await request({principalId:"local"})).json()).principalId).toBe("local");
 });
 it("fails closed on missing/contradictory/duplicate manifests and strips upstream diagnostic from failed storage read",async()=>{
  db().revisions[0].projectId="other-project";const foreign=await request();expect(foreign.status).toBe(200);expect((await foreign.json()).comparison).toEqual({kind:"unavailable"});
  expect(readCold).not.toHaveBeenCalled();db().revisions[0].projectId=p;
  db().projects[0].workingManifest.services.push({...db().projects[0].workingManifest.services[0]});
  expect((await (await request()).json()).comparison).toEqual({kind:"unavailable"});expect(readCold).not.toHaveBeenCalled();db().projects[0].workingManifest.services.pop();
  readCold.mockResolvedValueOnce(undefined);expect((await (await request()).json()).comparison).toEqual({kind:"unavailable"});
  readCold.mockRejectedValueOnce(new Error("PRIVATE_STORAGE_DIAGNOSTIC"));const busy=await request();expect(busy.status).toBe(503);expect(await busy.text()).not.toContain("PRIVATE_");
 });
 it("does not turn an invalid historic key, credential-looking key, duplicate service or dual-typed entry into a sendable name",async()=>{
  for(const key of ["invalid key with space", "ghp_"+"A".repeat(36)]){
   const hist=manifest();hist.services[0].env=[{key,value:"PRIVATE_LITERAL"}];
   readCold.mockResolvedValueOnce(hist);const response=await request();expect(response.status).toBe(200);const body=await response.json();
   expect(body.comparison.kind).toBe("unavailable");expect(JSON.stringify(body)).not.toContain(key);
  }
  const dual=manifest();dual.services[0].env=[{key:"PRIVATE_DUAL",value:"PRIVATE_LITERAL",secretRef:"PRIVATE_REF"}];
  readCold.mockResolvedValueOnce(dual);const out=await (await request()).json();expect(out.comparison.kind).toBe("unavailable");expect(JSON.stringify(out)).not.toContain("PRIVATE_");
  const duplicate=manifest();duplicate.services.push({...duplicate.services[0]});
  readCold.mockResolvedValueOnce(duplicate);expect((await (await request()).json()).comparison.kind).toBe("unavailable");
 });
 it("drops an in-flight read if the selected revision or account membership changed; the prior receipt cannot leak",async()=>{
  let resolve!:(v:AnyManifest)=>void;readCold.mockImplementationOnce(()=>new Promise<AnyManifest>(r=>{resolve=r;}));
  const first=request();await vi.waitFor(()=>expect(readCold).toHaveBeenCalledTimes(1));db().environments[0].deployedRevisionId="another-rev";resolve(manifest());const stale=await first;expect(stale.status).toBe(409);expect(await stale.text()).not.toContain("comparison\":");
  db().environments[0].deployedRevisionId=rev;readCold.mockImplementationOnce(()=>new Promise<AnyManifest>(r=>{resolve=r;}));
  const second=request();await vi.waitFor(()=>expect(readCold).toHaveBeenCalledTimes(2));db().members.splice(db().members.findIndex(m=>m.id==="viewer"),1);resolve(manifest());const denied=await second;expect(denied.status).toBe(403);expect(await denied.text()).not.toContain("PRIVATE_");
 });
});
