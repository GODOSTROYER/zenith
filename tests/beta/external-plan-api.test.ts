// Actual request middleware, workspace selection and browser guard. The signed identity provider
// and the native records reader are fixture boundaries; no cloud calls, application boot, or writes.
import {NextRequest} from "next/server";
import {beforeEach,describe,expect,it,vi} from "vitest";
import {tempDataDir} from "../_support/data-dir";
tempDataDir("external-plan-read-",{fast:true});process.env.ZENITH_STORE="file";
const x=vi.hoisted(()=>({signed:true,origin:"https://studio.test",ingress:true,verified:true,subject:"admin-a",
  user:{id:"admin-a",email:"admin@fixture.invalid",name:"Operator"},boot:vi.fn(),db:vi.fn(),topology:vi.fn(),read:vi.fn()}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:x.boot}));
vi.mock("@/lib/supabase/env",async orig=>({...await orig<typeof import("@/lib/supabase/env")>(),isSupabaseConfigured:()=>true,SUPABASE_URL:"http://127.0.0.1:54321",SUPABASE_PUBLIC_KEY:"fixture"}));
vi.mock("@/lib/supabase/route",()=>({sessionUserFromRequest:async()=>x.signed?x.user:null}));
vi.mock("@/lib/hosted/access/identity",()=>({verifyRequestIdentity:async()=>({subject:x.subject,email:x.user.email,emailVerified:x.verified})}));
vi.mock("@/lib/waitlist/enforcement",()=>({requireProductRequestAccess:async()=>{}}));
vi.mock("@/lib/beta/execution-ingress",()=>({executionIngress:()=>x.ingress?{origin:x.origin,stage:"review"}:undefined}));
vi.mock("@/lib/controlplane/db/open",async orig=>({...await orig<typeof import("@/lib/controlplane/db/open")>(),platformDb:x.db}));
vi.mock("@/lib/controlplane/db/repos/workflow-start-deploy-authority",async orig=>({...await orig<typeof import("@/lib/controlplane/db/repos/workflow-start-deploy-authority")>(),assertDefaultMcpProductTopology:x.topology}));
vi.mock("@/lib/beta/external-connections/plans",()=>({reviewExternalConnectionPlan:x.read}));
import {db,resetDb} from "@/lib/db/store";
import * as route from "@/app/api/projects/[id]/external-connection-plan/route";
const wanted={workspaceId:"studio",principalId:"admin-a",projectId:"p1",environmentId:"e1",serviceId:"svc1"};
const query={environmentId:"e1",serviceId:"svc1",profile:"postgres-direct",intent:"attach-existing"};
const path="/api/projects/p1/external-connection-plan";
const sentinel="PRIVATE_FIXTURE_DO_NOT_TRANSMIT";
function get(q=new URLSearchParams(query).toString(),headers:Record<string,string>={},href=x.origin+path){
 const req=new NextRequest(href+"?"+q,{headers:{"x-zenith-workspace":"studio",...headers}});
 return route.GET(req,{params:Promise.resolve({id:"p1"})});
}
function member(role:"admin"|"viewer"|"editor"|null,duplicate=false){
 const m={...x.user,workspaceId:"studio",role:role??"viewer"};
 resetDb({workspaces:[{id:"studio",slug:"studio",name:"Studio",createdAt:new Date(0).toISOString()}],members:role?duplicate?[m,m]:[m]:[]});
}
function native(extra:Record<string,unknown>={}){return {ok:true,profile:"postgres-direct",family:"postgres",intent:"attach-existing",planningOnly:true,effect:"none",
 status:"binding-records-reviewed",next:"confirm-postgres-mode",evidence:"postgres-tcp-5432-only",mode:"customer-owned",profileVariantVerified:false,
 review:"c".repeat(64),nextAction:sentinel,target:sentinel,recheckBy:new Date(Date.now()+100_000).toISOString(),confirmation:"not-confirmed",...extra};}
beforeEach(()=>{vi.clearAllMocks();Object.assign(x,{signed:true,verified:true,subject:x.user.id,ingress:true});x.db.mockResolvedValue({kind:"synthetic"});x.read.mockImplementation(async()=>native());member("admin");});
describe("read external connection plans through the signed project route",()=>{
 it("derives current admin, checks only scoped stored records, and projects no native receipt, locator or free-form text",async()=>{
  const snapshot=JSON.stringify(db());const res=await get();expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toContain("no-store");expect(res.headers.get("vary")).toMatch(/Cookie/);
  const out=await res.json();expect(out).toEqual({ok:true,scope:wanted,plan:{profile:"postgres-direct",intent:"attach-existing",status:"binding-records-reviewed",next:"confirm-postgres-mode",evidence:"postgres-tcp-5432-only",recheckBy:expect.any(String)}});
  expect(JSON.stringify(out)).not.toContain(sentinel);expect(x.read).toHaveBeenCalledExactlyOnceWith({kind:"synthetic"},{workspaceId:"studio",actorId:"admin-a"},{projectId:"p1",...query});expect(x.boot).not.toHaveBeenCalled();expect(JSON.stringify(db())).toBe(snapshot);
 });
 it("declines missing, duplicated, non-admin and changed membership without admitting the caller",async()=>{
  for(const r of ["viewer","editor",null] as const){member(r);const before=db().members.length;expect((await get()).status).toBe(404);expect(db().members.length).toBe(before);}
  member("admin",true);expect((await get()).status).toBe(404);member("admin");x.signed=false;expect((await get()).status).toBe(404);x.signed=true;x.verified=false;expect((await get()).status).toBe(404);
  x.verified=true;x.subject="other";expect((await get()).status).toBe(404);expect(x.read).not.toHaveBeenCalled();expect(x.boot).not.toHaveBeenCalled();
 });
 it("refuses cross-origin, incoming authority, foreign workspace, unconfigured ingress and noncanonical path",async()=>{
  const disallowed:Record<string,string>[]=[{origin:"https://foreign.test"},{"sec-fetch-site":"cross-site"},{"x-zenith-workspace":"not-studio"},{authorization:"Bearer fixture"},{"x-zenith-actor":"a"},{"x-zenith-actor-key":"a"}];
  for(const h of disallowed){
   const r=await get(undefined,h);expect(r.status).toBe(404);expect(await r.json()).toEqual({ok:false,code:"unavailable"});}
  expect((await get(undefined,{},"https://foreign.test"+path)).status).toBe(404);
  expect((await get(undefined,{},x.origin+path.replace("p1","other"))).status).toBe(400);
  x.ingress=false;expect((await get()).status).toBe(404);expect(x.read).not.toHaveBeenCalled();expect(x.boot).not.toHaveBeenCalled();
 });
 it("accepts only four single, bounded fields, never a URL, token, caller identity or generic profile",async()=>{
  const qs=new URLSearchParams(query).toString();
  for(const q of ["",qs+"&principalId=else",qs+"&workspaceId=x",qs+"&url=fixture",qs+"&secretRef=x",qs+"&serviceId=svc1",qs.replace("e1","%2e%2e%2fforeign"),qs.replace("postgres-direct","other"),qs.replace("attach-existing","connect")]){
   const r=await get(q);expect(r.status).toBe(400);expect(r.headers.get("cache-control")).toMatch(/no-store/);}
  expect(x.read).not.toHaveBeenCalled();
 });
 it("does not convert transaction or provision requests into approved connections",async()=>{
  const settings={profile:"postgres-transaction-pooler"};x.read.mockResolvedValueOnce(native({...settings,status:"catalog-only",reason:"profile-not-qualified",next:"inspect-recipe",review:null,recheckBy:null}));
  const t=await get(new URLSearchParams({...query,...settings}).toString());expect((await t.json()).plan.status).toBe("catalog-only");
  x.read.mockResolvedValueOnce(native(settings));expect((await get(new URLSearchParams({...query,...settings}).toString())).status).toBe(503);
  x.read.mockResolvedValueOnce(native({intent:"provision-new",status:"provision-not-offered",reason:"no-provisioner",next:"bring-existing"}));
  expect((await (await get(new URLSearchParams({...query,intent:"provision-new"}).toString())).json()).plan.status).toBe("provision-not-offered");
 });
 it("rejects malformed, expired, conflicting or unavailable receipts, using a neutral denial for foreign scope",async()=>{
  for(const r of [native({recheckBy:new Date(0).toISOString()}),native({recheckBy:new Date(Date.now()+3_600_000).toISOString()}),native({profile:"s3"}),native({next:"wire-secret"}),native({effect:"connected"}),native({review:sentinel}),native({profileVariantVerified:true}),{ok:false,code:"unavailable"}]){
   x.read.mockResolvedValueOnce(r);const res=await get();expect(res.status).toBe(503);expect(JSON.stringify(await res.json())).not.toContain(sentinel);}
  x.read.mockResolvedValueOnce({ok:false,code:"not_authorized"});const res=await get();expect(res.status).toBe(404);expect(await res.json()).toEqual({ok:false,code:"unavailable"});
 });
 it("never accepts or exposes a mutating method",async()=>{
  for(const fn of [route.POST,route.PUT,route.DELETE,route.PATCH,route.HEAD,route.OPTIONS]){const r=fn();expect(r.status).toBe(405);expect(r.headers.get("allow")).toBe("GET");expect(r.headers.get("cache-control")).toContain("no-store");}
  expect((await route.GET(new NextRequest(x.origin+path,{method:"POST"}),{params:Promise.resolve({id:"p1"})})).status).toBe(405);expect(x.read).not.toHaveBeenCalled();expect(x.boot).not.toHaveBeenCalled();
 });
});
