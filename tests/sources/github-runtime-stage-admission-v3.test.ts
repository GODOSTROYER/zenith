/** Product request guards and draft persistence are real; GitHub inspection and identity are synthetic. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlatformDb } from "@/lib/controlplane/types";
import type { SourceInspection } from "@/lib/sources/github/inspect";
import { Manifest } from "@/lib/domain/types";
import { v1View } from "@/lib/resources/upgrade";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("github-stage-admission-route-", { fast: true });
process.env.ZENITH_STORE = "file";
const state = vi.hoisted(() => ({
  identity: { id: "admin", name: "Admin", email: "admin@zenith.test" },
  db: undefined as PlatformDb | undefined, inspect: vi.fn<(...args:unknown[]) => Promise<SourceInspection>>(),
}));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/supabase/env", async original => ({ ...await original<typeof import("@/lib/supabase/env")>(),
  SUPABASE_URL: "http://auth.test", SUPABASE_PUBLIC_KEY: "synthetic-key", isSupabaseConfigured: () => true }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth: {
  getClaims: async () => ({ data: { claims: { sub: state.identity.id, aal: "aal2", exp: Date.now() / 1000 + 600,
    amr: [{ method: "totp", timestamp: Date.now() / 1000 }] } }, error: null }),
  getUser: async () => ({ data: { user: { id: state.identity.id, email_confirmed_at: new Date().toISOString(),
    factors: [{ factor_type: "totp", status: "verified" }] } }, error: null }),
} }) }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => state.identity }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/hosted/access/identity", () => ({ verifyRequestIdentity: async () => ({
  subject: state.identity.id, email: state.identity.email, emailVerified: true,
}) }));
vi.mock("@/lib/controlplane/db/open", async original => ({ ...await original<typeof import("@/lib/controlplane/db/open")>(), platformDb: async () => state.db! }));
vi.mock("@/lib/sources/github/inspect", async original => ({ ...await original<typeof import("@/lib/sources/github/inspect")>(),
  createGithubSourceInspector: () => state.inspect }));

const {db,resetDb}=await import("@/lib/db/store");
const {NextRequest}=await import("next/server");
const {openPlatformDb}=await import("@/lib/controlplane/db");
const {POST}=await import("@/app/api/actions/[actionId]/route");
await import("@/lib/actions/defs/system/services");
const {readReviewedGithubSource}=await import("@/lib/sources/github/release-source-witness");
const {changeProjectRepository}=await import("@/lib/sources/github/project-source");
const projectId="portfolio",workspaceId="team",bindingId="binding",branch="main", sha="a".repeat(40), digest="b".repeat(64);
const candidate={root:"",strategy:"dockerfile",dockerfile:"Dockerfile",needsDockerfile:false,confidence:"high",note:""} as const;
const inspect:SourceInspection={owner:"acme",repo:"web",repositoryId:7,bindingId,bindingVersion:1,commitSha:sha,viaBinding:true,
  monorepo:false,truncated:false,execution:"static_only",candidates:[candidate],selected:candidate,unknowns:[],
  buildSource:{repo:"acme/web",ref:sha,dockerfile:"Dockerfile",contextDir:"",contextDigest:digest},
  plan:{root:"",apps:[],multiApp:false,needsAppChoice:false,services:[{root:"",name:"web",kind:"web",confidence:"high",port:8080}],
    datastores:[],envVars:[],builds:[],migrations:[],risks:[],unknowns:[]}};
const submitted={projectId,name:"web",kind:"web",repo:"https://github.com/acme/web",ref:sha,dockerfile:"Dockerfile",port:8080,
  githubImport:{bindingId,branch,root:"",sourceVersion:1,bindingVersion:1,proof:{contextDir:"",contextDigest:digest}}};
const context={params:Promise.resolve({actionId:"system.addService"})};
const post=(input:object,scope=projectId,mode:"plan"|"execute"="execute")=>POST(new NextRequest("https://zenith.test/api/actions/system.addService",{method:"POST",
  headers:{"x-zenith-workspace":workspaceId,origin:"https://zenith.test","content-type":"application/json"},
  body:JSON.stringify({mode,scope:{projectId:scope},input})}),context);
const services=()=>v1View(db().projects[0].workingManifest).services;
beforeAll(async()=>{state.db=await openPlatformDb({kind:"pglite"});},90000);
afterAll(async()=>{await state.db?.close();}); afterEach(()=>vi.unstubAllEnvs());
beforeEach(async()=>{
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN","https://zenith.test");vi.stubEnv("ZENITH_HOSTED_MODE","0");
  resetDb({workspaces:[{id:workspaceId,name:"Team",slug:workspaceId,createdAt:new Date(0).toISOString()}],
    members:[{...state.identity,workspaceId,role:"admin"}],
    projects:[{id:projectId,workspaceId,name:"Portfolio",slug:projectId,workingManifest:Manifest.parse({version:1}),createdAt:new Date(0).toISOString(),origin:{type:"blank"}}]});
  const sql=state.db!;
  await sql.query("delete from platform.github_project_sources where workspace_id=$1",[workspaceId]);
  await sql.query("delete from platform.github_source_bindings where workspace_id=$1",[workspaceId]);
  await sql.query("insert into platform.github_source_bindings(workspace_id,binding_id,app_id,installation_id,repository_id,owner,repo,version,bound_by) values($1,$2,'1',2,7,'acme','web',1,'admin')",[workspaceId,bindingId]);
  await changeProjectRepository(sql,workspaceId,"admin",{projectId,bindingId,expectedVersion:0,ref:branch,root:"",contextDir:""},async()=>{});
  state.inspect.mockReset().mockResolvedValue(structuredClone(inspect));
});
describe("real system.addService HTTP admission for guided Github imports",()=>{
  it("reads the attached branch and its one exact web process before staging, and retries without duplicating it",async()=>{
    const reply=await post(submitted);
    expect(reply.status).toBe(200); expect(await reply.json()).toMatchObject({result:{ok:true}});
    expect(state.inspect).toHaveBeenCalledWith(expect.objectContaining({accessKind:"installed",workspaceId,owner:"acme",repo:"web",ref:"main",root:".",contextDir:""}));
    expect(services()).toHaveLength(1);expect(services()[0]).toMatchObject({kind:"web",port:8080,source:{ref:sha,contextDigest:digest}});
    const again=await post({...submitted,port:undefined});
    expect(await again.json()).toMatchObject({result:{ok:true}});expect(services()).toHaveLength(1);expect(services()[0].port).toBe(8080);
  });
  it("saves the detected health path only after an explicit, exact choice; an existing service is never overwritten",async()=>{
    const observation=structuredClone(inspect);observation.plan.services[0].healthPath="/healthz";state.inspect.mockResolvedValue(observation);
    expect((await post({...submitted,healthPath:"/readyz"})).status).toBe(409);expect(services()).toHaveLength(0);
    const first=await post({...submitted,healthPath:"/healthz"});expect((await first.json()).result.ok).toBe(true);expect(services()[0].healthPath).toBe("/healthz");
    { const fresh=structuredClone(observation);fresh.plan.services[0].healthPath="/readyz";state.inspect.mockResolvedValue(fresh);
     const changed=await post({...submitted,healthPath:"/readyz"});expect((await changed.json()).result?.ok).not.toBe(true);expect(services()[0].healthPath).toBe("/healthz");}
    expect(db().deployments).toHaveLength(0);
  });
  it("persists only a successful explicit stage and refuses any other project, service or recipe",async()=>{
    const sql=state.db!;
    expect((await post(submitted,projectId,"plan")).status).toBe(200);
    expect(await sql.query("select receipt_digest from platform.github_staged_source_witnesses where workspace_id=$1",[workspaceId])).toEqual([]);
    const applied=await post(submitted); expect((await applied.json()).result.ok).toBe(true);
    const service=services()[0]; if(service.source.type!=="git")throw Error("expected staged Git source");
    const request={workspaceId,projectId,serviceId:service.id,source:service.source};
    const good=await sql.tx(tx=>readReviewedGithubSource(tx,request)); expect(good).toMatchObject({ok:true,witness:{repositoryId:7,bindingId,bindingVersion:1,sourceVersion:1,appId:"1",installationId:2,commitSha:sha,contextDigest:digest}});
    for(const mismatch of [{...request,workspaceId:"other"},{...request,projectId:"other"},{...request,serviceId:"other"},
      ...[{ref:"c".repeat(40)},{contextDigest:"d".repeat(64)},{repo:"acme/other"},{dockerfile:"Otherfile"},{contextDir:"lib"},{ref:"main"},{repo:"https://example.test/repo"}].map(p=>({...request,source:{...service.source,...p}}))]){
      expect((await readReviewedGithubSource(sql,mismatch)).ok).toBe(false);
    }
    expect(db().deployments).toHaveLength(0);
  });
  it("revocation, regrant of the same repository and reconnecting the same attachment do not revive prior approval",async()=>{
    const sql=state.db!; expect((await(await post(submitted)).json()).result.ok).toBe(true);
    const s=services()[0]; if(s.source.type!=="git") throw Error("expected Git");const req={workspaceId,projectId,serviceId:s.id,source:s.source};
    const old=await readReviewedGithubSource(sql,req); if(!old.ok) throw Error("expected initial witness");
    await sql.query("update platform.github_source_bindings set revoked_at=clock_timestamp(),version=2 where workspace_id=$1 and binding_id=$2",[workspaceId,bindingId]);
    expect(await readReviewedGithubSource(sql,req,{expectedDigest:old.digest})).toEqual({ok:false,reason:"changed"});
    await sql.query("update platform.github_source_bindings set revoked_at=null,version=3 where workspace_id=$1 and binding_id=$2",[workspaceId,bindingId]);
    expect((await readReviewedGithubSource(sql,req)).ok).toBe(false);
    state.inspect.mockResolvedValue({...structuredClone(inspect),bindingVersion:3});
    expect((await(await post({...submitted,githubImport:{...submitted.githubImport,bindingVersion:3}})).json()).result.ok).toBe(true);
    const refreshed=await readReviewedGithubSource(sql,req); expect(refreshed.ok).toBe(true);
    expect((await readReviewedGithubSource(sql,req,{expectedDigest:old.digest})).ok).toBe(false);
    await changeProjectRepository(sql,workspaceId,"admin",{projectId,bindingId,expectedVersion:1,ref:branch},async()=>{});
    expect((await readReviewedGithubSource(sql,req)).ok).toBe(false);expect(db().deployments).toHaveLength(0);
  });
  it.each(["editor","viewer"] as const)("does not issue a witness for a %s who can read some workspace metadata",async role=>{
    db().members[0].role=role; const denied=await post(submitted);expect(denied.status).toBe(403);
    expect(await state.db!.query("select receipt_digest from platform.github_staged_source_witnesses where workspace_id=$1",[workspaceId])).toEqual([]);
    expect(services()).toHaveLength(0);
  });
  it.each(["worker","multiple","sibling","port","ref","grant","attachment","role","truncated"])("refuses %s drift before mutating a local draft",async failure=>{
    const changed=structuredClone(inspect);
    if(failure==="worker") changed.plan.services[0].kind="worker";
    if(failure==="multiple") changed.plan.services.push({...changed.plan.services[0],name:"second"});
    if(failure==="sibling") changed.plan.services[0].root="other";
    if(failure==="ref") changed.commitSha="c".repeat(40);
    if(failure==="truncated") changed.truncated=true;
    state.inspect.mockImplementationOnce(async()=>{
       if(failure==="grant") await state.db!.query("update platform.github_source_bindings set version=version+1 where workspace_id=$1",[workspaceId]);
       if(failure==="attachment") await state.db!.query("update platform.github_project_sources set version=version+1 where workspace_id=$1",[workspaceId]);
       if(failure==="role") db().members[0].role="viewer";
       return changed;
    });
    const response=await post(failure==="port"?{...submitted,port:3100}:submitted);
    expect(response.status).toBe(failure==="role"?403:409);
    expect(services()).toHaveLength(0);
  });
  it("requires exact project scope and bound browser input, leaves ordinary manual additions unchanged",async()=>{
    const wrong=await post(submitted,"other");expect(wrong.status).toBe(400);
    const legacy=await post({...submitted,githubImport:{...submitted.githubImport,bindingVersion:undefined}});expect(legacy.status).toBe(400);
    const response=await post({projectId,name:"manual",kind:"worker",image:"fixture/worker:one"});
    expect(await response.json()).toMatchObject({result:{ok:true}});expect(services()[0]).toMatchObject({kind:"worker"});expect(state.inspect).not.toHaveBeenCalled();
  });
});
