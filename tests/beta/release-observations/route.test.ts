/** Actual authenticated read middleware/store. The SQL read seam is injected; its
 * real migration, privileges and persistence are independently tested in ledger.test.ts. */
import {NextRequest} from "next/server";
import {afterEach,beforeEach,describe,expect,it,vi} from "vitest";
import {tempDataDir} from "../../_support/data-dir";
tempDataDir("zenith-test-observation-route-",{fast:true});
const {identity,read,boot}=vi.hoisted(()=>({identity:vi.fn(),read:vi.fn(),boot:vi.fn(()=>{throw Error("Unexpected boot");})}));
vi.mock("@/lib/server/actor",async old=>({...await old<object>(),resolveRequest:identity}));
vi.mock("@/lib/server/beta-release-observation",()=>({readBetaReleaseObservation:read}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:boot}));
const route=await import("@/app/api/deployments/[id]/release-observation/route");
const {db}=await import("@/lib/db/store");
const {seed,ctx}=await import("../../bridge/support");
const ws=ctx.workspaceId,p=ctx.projectId!,e=ctx.environmentId!,run="held-run",r="bridge-r1",scope={workspaceId:ws,projectId:p,environmentId:e,deploymentId:run,revisionId:r};
const who="viewer";
const request=(q:Record<string,string>={},suffix="")=>route.GET(new NextRequest("http://local.test/api/deployments/"+run+"/release-observation?"+new URLSearchParams({
 workspace:ws,principal:who,project:p,env:e,revision:r,...q})+suffix),{params:Promise.resolve({id:run})});
beforeEach(()=>{
 seed();const d=db();d.deployments.push({id:run,projectId:p,environmentId:e,revisionId:r,actor:ctx.actor,status:"planning",steps:[],outputs:[],estCostDeltaUsd:0,changeSummary:"PRIVATE_DRAFT",guidedReviewHeld:true,createdAt:"2026-02-10T12:00:00Z"});
 identity.mockReset().mockImplementation(()=>({workspace:d.workspaces[0],user:{id:who,name:"viewer",email:"private@example.invalid"},member:db().members.find(x=>x.id===who&&x.workspaceId===ws)}));
 read.mockReset().mockResolvedValue({...scope,origin:"local-rehearsal",available:0});boot.mockClear();vi.stubGlobal("fetch",vi.fn(()=>{throw Error("no provider");}));
});
afterEach(()=>{expect(boot).not.toHaveBeenCalled();expect(fetch).not.toHaveBeenCalled();vi.unstubAllGlobals();});
describe("release observation GET",()=>{
 it("authorizes current actor and exact saved release, is no-store, and exposes no ingestion or external operation",async()=>{
   const res=await request();expect(res.status).toBe(200);const b=await res.json();expect(b.scope).toEqual({...scope,principalId:who,role:"viewer"});
   expect(read.mock.calls[0][0]).toEqual(b.scope);expect(res.headers.get("cache-control")).toBe("no-store");
   expect(JSON.stringify(b)).not.toMatch(/private@example|PRIVATE_DRAFT/);expect("POST" in route).toBe(false);
 });
 it("rejects unauthorized, swapped or duplicate selectors before reading",async()=>{
   for(const k of ["workspace","principal","project","env","revision"])expect((await request({[k]:"different"})).status).toBe(404);
   expect((await request({},"&env="+e)).status).toBe(404);expect((await request({},"&set=serving")).status).toBe(404);
   expect(read).not.toHaveBeenCalled();db().members=db().members.filter(m=>m.id!==who);expect([401,403]).toContain((await request()).status);expect(read).not.toHaveBeenCalled();
 });
 it("withdraws results on scope changes/revocation mid-read and never publishes unverified fallback",async()=>{
   let done!:(v:unknown)=>void;read.mockImplementationOnce(()=>new Promise(r=>done=r));const req=request();
   await vi.waitFor(()=>expect(read).toHaveBeenCalledOnce());db().members=db().members.filter(m=>m.id!==who);done({url:"PRIVATE_SENTINEL"});
   const denied=await req;expect(denied.status).toBe(403);expect(await denied.text()).not.toMatch(/PRIVATE_SENTINEL/);
 });
 it("distinguishes hidden/missing from unavailable without leaking database error",async()=>{
   read.mockResolvedValueOnce(null);expect((await request()).status).toBe(404);
   read.mockRejectedValueOnce(Error("PRIVATE_SQL"));const res=await request();expect(res.status).toBe(503);expect(await res.text()).not.toContain("PRIVATE_SQL");
 });
});
