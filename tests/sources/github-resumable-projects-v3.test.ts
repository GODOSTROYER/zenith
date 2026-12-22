/** Actual HTTP, role checks, product graph and migrated PGlite; auth and records are local synthetic fixtures. */
import {afterAll,beforeAll,beforeEach,expect,it,vi} from "vitest";
import {NextRequest} from "next/server";
import type {PlatformDb} from "@/lib/controlplane/types";
import {emptyManifest,type Project,type Environment} from "@/lib/domain/types";
import {tempDataDir} from "../_support/data-dir";
tempDataDir("zenith-resume-v3-");process.env.ZENITH_STORE="file";
const probe=vi.hoisted(()=>({sql:undefined as PlatformDb|undefined,late:undefined as (()=>void)|undefined,
 user:{id:"owner",email:"owner@example.test",name:"Owner"},opens:0}));
vi.mock("@/lib/supabase/env",async orig=>({...await orig<typeof import("@/lib/supabase/env")>(),SUPABASE_URL:"http://auth.test",SUPABASE_PUBLIC_KEY:"synthetic",isSupabaseConfigured:()=>true}));
vi.mock("@/lib/supabase/route",()=>({sessionUserFromRequest:async()=>probe.user}));
vi.mock("@/lib/waitlist/enforcement",()=>({requireProductRequestAccess:async()=>undefined}));
vi.mock("@/lib/hosted/access/identity",()=>({verifyRequestIdentity:async()=>({subject:probe.user.id,email:probe.user.email,emailVerified:true})}));
vi.mock("@/lib/controlplane/db/open",async orig=>({...await orig<typeof import("@/lib/controlplane/db/open")>(),platformDb:async()=>{probe.opens++;if(probe.late)probe.late();return probe.sql!;}}));
vi.mock("@/lib/server/boot",()=>({ensureBoot:async()=>{throw Error("This is a read-only route.");}}));
const {openPlatformDb}=await import("@/lib/controlplane/db");
const {db,resetDb}=await import("@/lib/db/store");
const {GET}=await import("@/app/api/platform/v1/github/resumable-projects/route");
const {uniqueGithubCandidates}=await import("@/lib/view/github-resume-projects");
const ws=(id:string)=>({id,name:id,slug:id,createdAt:"2026-01-01"});
function p(id:string,workspaceId="team",mark=true):Project{return {id,slug:id,name:"Private name "+id,workspaceId,workingManifest:emptyManifest(),createdAt:"2026-01-01",origin:mark?{type:"blank",setup:"github"}:{type:"blank"}};}
function e(id:string):Environment{return{id:"env-"+id,name:"sandbox",projectId:id,class:"sandbox",region:"local",connectionId:"test",baseDomain:"sandbox.example.test",createdAt:"2026-01-01",policies:{approvalRequired:false,allowStatefulDeletion:false}};}
const read=(params="workspace=team&principal=owner",header="team")=>GET(new NextRequest("http://test/api/platform/v1/github/resumable-projects?"+params,{headers:{"x-zenith-workspace":header}}),{params:Promise.resolve({})});
beforeAll(async()=>{
 probe.sql=await openPlatformDb({kind:"pglite"});const sql=probe.sql;
 for(const w of ["team","other"]){await sql.query("insert into platform.github_source_bindings(workspace_id,binding_id,app_id,installation_id,repository_id,owner,repo,version,bound_by) values($1,'bound','app',1,7,'sensitive-owner','sensitive-repository',1,'admin')",[w]);}
 for(const [w,id,detached] of [["team","attached",false],["team","detached",true],["other","pending",false]] as const)
  await sql.query("insert into platform.github_project_sources(workspace_id,project_id,binding_id,ref,updated_by,detached_at) values($1,$2,'bound','secret-ref','owner',case when $3::boolean then now() else null end)",[w,id,detached]);
},120000);
afterAll(async()=>{await probe.sql?.close();});
beforeEach(()=>{probe.opens=0;probe.late=undefined;const ps=[p("pending"),p("attached"),p("detached"),p("legacy","team",false),p("foreign","other"),p("without-env")];
 resetDb({workspaces:[ws("team"),ws("other")],members:[{...probe.user,role:"admin",workspaceId:"team"}],projects:ps,environments:ps.filter(i=>i.id!=="without-env").map(i=>e(i.id))});
});
it("grants only positive project ID + slug for a saved, untouched, never-attached import and never grants or changes anything",async()=>{
 const before=JSON.stringify(db()),res=await read();expect(res.status).toBe(200);expect(res.headers.get("cache-control")).toContain("no-store");
 const text=await res.text();expect(JSON.parse(text)).toEqual({workspaceId:"team",principalId:"owner",projects:[{id:"pending",slug:"pending"}]});
 expect(text).not.toMatch(/legacy|detached|attached|without-env|foreign|secret-ref|sensitive|manifest|private name/i);
 expect(JSON.stringify(db())).toBe(before);expect(probe.opens).toBe(1);
});
it("does not confuse ambiguous scoped slugs, nonempty manifests or a removed project with an abandoned import",async()=>{
 expect(uniqueGithubCandidates([p("pending"),p("pending","other")],"team")).toEqual([]);
 const duplicate={...p("another"),slug:"pending"};expect(uniqueGithubCandidates([p("pending"),duplicate,p("foreign","other")],"team")).toEqual([]);
 db().projects.find(x=>x.id==="pending")!.workingManifest={...emptyManifest(),bindings:[{from:"s",to:"r"}]} as Project["workingManifest"];
 expect((await(await read()).json()).projects).toEqual([]);
});
it("refuses fake actor/workspace/duplicate query or insufficient current role before a source query; no cross-scope keys",async()=>{
 for(const r of [await read("workspace=other&principal=owner","other"),await read("workspace=team&principal=another"),await read("workspace=team&principal=owner&principal=owner"),await read(undefined,"other")]){
  expect(r.status).toBeGreaterThanOrEqual(400);expect(await r.text()).not.toMatch(/sensitive|pending|"projects"/);
 }
 db().members[0].role="viewer";expect((await read()).status).toBeGreaterThanOrEqual(400);expect(probe.opens).toBe(0);
});
it("withdraws prior source absence when membership or project changes during SQL read",async()=>{
 probe.late=()=>{db().members[0].role="editor";};const refused=await read();expect(refused.status).toBeGreaterThanOrEqual(400);expect(await refused.text()).not.toContain("pending");
 db().members[0].role="admin";probe.late=()=>{db().projects=db().projects.filter(p=>p.id!=="pending");};const changed=await read();expect((await changed.json()).projects).toEqual([]);
});
