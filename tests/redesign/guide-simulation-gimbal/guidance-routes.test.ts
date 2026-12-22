/** The actual request wrappers/entry points, with isolated file DB and mocked auth claims. */
import { NextRequest } from "next/server";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../../_support/data-dir";

const DATA=tempDataDir("zenith-guidance-", {fast:true});
// Product file storage is under test. Never inherit a real tenant/control URL.
vi.stubEnv("ZENITH_STORE","file");
const localOnly=()=>{
  for (const name of ["ZENITH_PLATFORM_DB","ZENITH_PLATFORM_DB_URL","SUPABASE_DB_URL","ZENITH_OTEL_EXPORTER_OTLP_ENDPOINT"])
    vi.stubEnv(name,undefined);
};
const session = vi.hoisted(() => ({ id: "person-a" as string | null, user: vi.fn(), normalize: vi.fn() }));
vi.mock("@/lib/supabase/env", async base => ({ ...await base<typeof import("@/lib/supabase/env")>(), isSupabaseConfigured: () => true }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () =>
  session.id ? { id:session.id,name:session.id,email:session.id+"@example.test" } : null }));
vi.mock("@supabase/ssr", () => ({ createServerClient: () => ({ auth:{getUser:session.user} }) }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async()=>undefined }));
// Even without an explicit platform DB setting, the MFA lookup would open
// and migrate a new PGlite database on the first PATCH. That tests a
// different subsystem and can exhaust this test's wall-clock budget.
vi.mock("@/lib/auth/mfa-policy", () => ({ workspaceMfaControl: async()=>({
  privilegedActionsRequireAal2:true,requireForAllMutations:false,maxAgeSeconds:null,
}) }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async()=>undefined }));
vi.mock("@/lib/navigator/llm", () => ({ normalizeGoal:session.normalize }));

const {db,resetDb}=await import("@/lib/db/store");
const {emptyManifest}=await import("@/lib/domain/types");
const {registerAllActions}=await import("@/lib/actions/defs");
const {GET:read,PATCH:write}=await import("@/app/api/account/guide/route");
const {POST:ask}=await import("@/app/api/navigator/ask/route");
const {buildAccountExport,removeAccountRecordsAsync}=await import("@/lib/server/account");
const at="2026-12-01T11:00:00.000Z";
const routeCtx={params:Promise.resolve({})};
const request=(part:string, method:string, body?:unknown, workspace="ws-a", origin="https://zenith.test")=>
  new NextRequest("https://zenith.test"+part, {
    method, headers:{origin,"content-type":"application/json",cookie:"zenith-workspace="+workspace},
    ...(body===undefined?{}:{body:JSON.stringify(body)}),
  });
const tour=(workspaceId="ws-a")=>({workspaceId,expectedPrincipalId:session.id,tour:"tips",intentId:"998a223d-b109-4b23-8077-f65c229f1a0f",progress:{status:"done",step:1,dismissed:["new-project-name"]}});
const guideGet=(w="ws-a",p=session.id)=>"/api/account/guide?"+new URLSearchParams({workspaceId:w,expectedPrincipalId:p??"signed-out"});
const bound=(env="env-a")=>({workspaceId:"ws-a",projectId:"project-a",environmentId:env});
const member=(id:string,workspaceId:string)=>({id,workspaceId,name:id,email:id+"@example.test",role:"viewer" as const});

beforeAll(async()=>{
  localOnly();
  // Warm the real transport's lazy module imports in setup, before timing
  // an individual request; this makes shell/CI concurrency reproducible.
  await import("@/lib/ops/admission");
  await import("@/lib/auth/session-revocation");
  await import("@/lib/auth/mfa-routes");
});
beforeEach(()=>{
  localOnly();
  vi.stubEnv("ZENITH_PLATFORM_ORIGIN","https://zenith.test");
  session.id="person-a";
  session.user.mockResolvedValue({data:{user:{id:"person-a"}},error:null});
  session.normalize.mockReset().mockImplementation(async(text:string)=>({text,usedLlm:false}));
  resetDb({
    workspaces:["a","b"].map(s=>({id:"ws-"+s,slug:s,name:"Workspace "+s,ownerId:"owner-"+s,createdAt:at})),
    members:[member("person-a","ws-a"),member("person-a","ws-b"),member("person-b","ws-a")],
    projects:["a","b"].map(s=>({id:"project-"+s,slug:s,name:"Project "+s,workspaceId:"ws-"+s,workingManifest:emptyManifest(),origin:{type:"blank"},createdAt:at})),
    environments:[{id:"env-a",projectId:"project-a",name:"Production",class:"production",connectionId:"conn-a",region:"local-1",
      policies:{approvalRequired:true,allowStatefulDeletion:false},baseDomain:"test.invalid",createdAt:at,deployedRevisionId:"rev-42"},
      {id:"env-a2",projectId:"project-a",name:"Staging",class:"staging",connectionId:"conn-a",region:"local-1",
      policies:{approvalRequired:false,allowStatefulDeletion:false},baseDomain:"test.invalid",createdAt:at},
      {id:"env-b",projectId:"project-b",name:"Other production",class:"production",connectionId:"conn-b",region:"local-1",
      policies:{approvalRequired:true,allowStatefulDeletion:false},baseDomain:"test.invalid",createdAt:at}],
    revisions:[{id:"rev-42",projectId:"project-a",number:42,manifest:emptyManifest(),message:"Recorded",createdAt:at,author:{type:"user",id:"person-a",name:"A"}}],
    alertEvents:[{id:"alert-a",ruleId:"rule-a",projectId:"project-a",environmentId:"env-a",firedAt:at,
      summary:"untrusted alert text",detail:"never forwarded",simulated:true,severity:"medium"}],
    settings:{autonomy:"autonomous"},
  });
  registerAllActions();
});
afterEach(()=>vi.unstubAllEnvs());

describe("Account guide",()=>{
  it("writes through to disk, reads back independently, and exposes own preference in account export",async()=>{
    let res=await write(request("/api/account/guide","PATCH",tour()),routeCtx);expect(res.status).toBe(200);
    expect(readdirSync(DATA).some(file=>file.endsWith(".json") && readFileSync(join(DATA,file),"utf8").includes("account-guide:v1:person-a:ws-a"))).toBe(true);
    res=await read(request(guideGet(),"GET"),routeCtx);
    expect(await res.json()).toEqual({workspaceId:"ws-a",principalId:"person-a",progress:{tips:tour().progress}});
    expect(buildAccountExport(member("person-a","ws-a")).workspaces.find(w=>w.workspace.id==="ws-a")?.guideProgress).toEqual({tips:tour().progress});
  });
  it("does not cross workspace or account; a caller-supplied identity is refused", async()=>{
    await write(request("/api/account/guide","PATCH",tour()),routeCtx);
    expect((await write(request("/api/account/guide","PATCH",tour("ws-b")),routeCtx)).status).toBe(409);
    expect((await write(request("/api/account/guide","PATCH",{...tour(),userId:"person-b"}),routeCtx)).status).toBe(400);
    expect(await (await read(request(guideGet("ws-b"),"GET",undefined,"ws-b"),routeCtx)).json()).toMatchObject({progress:{}});
    session.id="person-b";session.user.mockResolvedValue({data:{user:{id:"person-b"}},error:null});
    expect(await (await read(request(guideGet(),"GET"),routeCtx)).json()).toMatchObject({progress:{}});
  });
  it("migrates only missing tours, never overwriting a newer account choice",async()=>{
    await write(request("/api/account/guide","PATCH",tour()),routeCtx);
    const requestOld={...tour(),progress:{status:"skipped",step:0},onlyIfMissing:true};
    expect(await (await write(request("/api/account/guide","PATCH",requestOld),routeCtx)).json()).toMatchObject({workspaceId:"ws-a",principalId:"person-a",intentId:requestOld.intentId,tour:"tips",progress:{tips:tour().progress}});
  });
  it("rejects signed-out and cross-origin writers",async()=>{
    expect((await write(request("/api/account/guide","PATCH",tour(),"ws-a","https://elsewhere.test"),routeCtx)).status).toBe(403);
    session.id=null;
    expect((await write(request("/api/account/guide","PATCH",tour()),routeCtx)).ok).toBe(false);
    expect(Object.keys(db().settings).some(k=>k.startsWith("account-guide:"))).toBe(false);
  });
  it("holds an old same-workspace write across a real subject switch, refuses unbound fields and never creates preferences for the new account",async()=>{
    const before=tour();session.id="person-b";session.user.mockResolvedValue({data:{user:{id:"person-b"}},error:null});
    expect((await write(request("/api/account/guide","PATCH",before),routeCtx)).status).toBe(409);
    const oldRead=await read(request(guideGet("ws-a","person-a"),"GET"),routeCtx);expect(oldRead.status).toBe(409);expect(await oldRead.text()).not.toContain("progress");
    expect((await write(request("/api/account/guide","PATCH",{...tour(),expectedPrincipalId:undefined}),routeCtx)).status).toBe(400);
    expect((await write(request("/api/account/guide","PATCH",{...tour(),progress:{status:"done",step:1,dismissed:["sensitive.project/123"]}}),routeCtx)).status).toBe(400);
    expect(Object.keys(db().settings).some(k=>k.startsWith("account-guide:"))).toBe(false);
  });
  it("an acknowledged Skip cannot be resurrected by an older step, and Finish remains cosmetic for only this tour",async()=>{
    const writeProgress=async(status:string,step:number)=>{const command={...tour(),tour:"workspace",intentId:crypto.randomUUID(),progress:{status,step}};
      const r=await write(request("/api/account/guide","PATCH",command),routeCtx);expect(r.status).toBe(200);expect(r.headers.get("cache-control")).toBe("no-store");
      const ack=await r.json();expect(ack).toMatchObject({intentId:command.intentId,tour:"workspace",workspaceId:"ws-a",principalId:"person-a"});return ack.progress.workspace;};
    const before=[db().projects.length,db().deployments.length,db().connections.length];
    expect((await writeProgress("skipped",2)).status).toBe("skipped");expect((await writeProgress("in_progress",1)).status).toBe("skipped");
    expect((await writeProgress("done",2)).status).toBe("done");expect((await writeProgress("skipped",0)).status).toBe("done");
    expect([db().projects.length,db().deployments.length,db().connections.length]).toEqual(before);
  });
  it("purges only the deleted account's guide preferences", async()=>{
    await write(request("/api/account/guide","PATCH",tour()),routeCtx);
    session.id="person-b";session.user.mockResolvedValue({data:{user:{id:"person-b"}},error:null});
    await write(request("/api/account/guide","PATCH",tour()),routeCtx);
    await removeAccountRecordsAsync(member("person-a","ws-a"),"account-deletion-fixture");
    expect(Object.keys(db().settings)).not.toContain("account-guide:v1:person-a:ws-a");
    expect(Object.keys(db().settings)).toContain("account-guide:v1:person-b:ws-a");
  });
});

describe("Scoped Gimbal asks",()=>{
  const call=(scope:unknown,prompt:string)=>ask(request("/api/navigator/ask","POST",{scope,prompt}),routeCtx);
  it("answers recorded questions even in Observe, without creating or executing a run",async()=>{
    db().settings.autonomy="observe";
    const revision=await call(bound(),"What is running here?");
    expect(await revision.json()).toMatchObject({kind:"answer",basis:"recorded",text:expect.stringContaining("r42")});
    const alert=await call({...bound(),alertId:"alert-a"},"Why did this alert fire?");
    expect(await alert.json()).toMatchObject({kind:"answer",basis:"recorded",text:expect.stringContaining("simulated or estimated, not measured")});
    expect(db().navigatorRuns).toHaveLength(0);expect(db().deployments).toHaveLength(0);expect(session.normalize).not.toHaveBeenCalled();
  });
  it.each([
    [bound("env-b"),"foreign environment"],
    [{...bound(),projectId:"project-b"},"foreign project"],
    [{...bound(),serviceId:"unbound"},"missing service"],
    [{...bound("env-a2"),alertId:"alert-a"},"mismatched alert environment"],
    [{...bound(),deploymentId:"unknown"},"missing deployment"],
    [{...bound(),workspaceId:"ws-b"},"mismatched workspace"],
  ])("rejects inconsistent binding %s (%s)",async (scope, reason)=>{
    expect((await call(scope,"What is running here?")).status, reason).toBe(404);
    expect(db().navigatorRuns).toHaveLength(0);expect(session.normalize).not.toHaveBeenCalled();
  });
  it("requires project selection before making a plan",async()=>{
    expect(await (await call({workspaceId:"ws-a"},"deploy to production")).json()).toMatchObject({kind:"unavailable",reason:expect.stringContaining("Pick a project")});
  });
  it("persists a scoped production plan, keeps approval and never deploys on Ask",async()=>{
    const res=await call(bound(),"deploy to production");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({kind:"run",run:{status:"awaiting_approval",steps:[{actionId:"deploy.plan",input:{environmentId:"env-a"}},{
      actionId:"deploy.apply",needsApproval:true,input:{environmentId:"env-a"},status:"proposed",
    }]}});
    expect(session.normalize.mock.calls[0][2].map((e:{id:string})=>e.id)).toEqual(["env-a"]);
    expect(db().deployments).toHaveLength(0);
  });
  it("cannot plan a deployment to a different environment in the same project",async()=>{
    const res=await call(bound("env-a2"),"deploy to production");
    expect(await res.json()).toMatchObject({kind:"run",run:{steps:[{actionId:"_blocked"}]}});
    expect(session.normalize).not.toHaveBeenCalled();
    expect(db().deployments).toHaveLength(0);
  });
});

describe("Simulation quote and staging binding",()=>{
  const actor={type:"user" as const,id:"person-a",name:"A"};
  const scope={actor,workspaceId:"ws-a",projectId:"project-a",environmentId:"env-a"};
  const fixtureService={id:"svc-api",name:"api",kind:"web",source:{type:"image",image:"nginx:1.26"},size:"small",replicas:2,env:[],ownership:"managed"} as const;
  it("uses the selected pricing target in the scale quote and refuses a newly changed draft at staging",async()=>{
    const {runAction}=await import("@/lib/actions/core");
    const {diffManifests}=await import("@/lib/domain/graph");
    const {contentHash,Service}=await import("@/lib/domain/types");
    const {environmentPricer}=await import("@/lib/cost/environment");
    db().members[0].role="admin";
    const project=db().projects[0], env=db().environments[0];
    db().connections.push({id:"conn-a",workspaceId:"ws-a",provider:"sandbox",label:"Sandbox",
      region:"local-1",status:"healthy",grantedPermissions:[],createdAt:at});
    project.workingManifest.services.push(Service.parse(fixtureService));
    const before=structuredClone(project.workingManifest),next=structuredClone(before);
    next.services[0].replicas=4;
    const change={serviceId:"svc-api",replicas:4,previewBinding:{environmentId:env.id,draftHash:contentHash(before),deployedRevisionId:"rev-42"}};
    const {plan}=await runAction("ops.scaleService",scope,change,{mode:"plan"});
    expect(plan?.blocked).toBeUndefined();
    expect(plan?.costDeltaUsd).toBe(diffManifests(before,next,environmentPricer(env)).totalCostDeltaUsd);
    expect(project.workingManifest).toEqual(before);
    project.workingManifest.services[0].replicas=3;
    const {result}=await runAction("ops.scaleService",scope,change,{mode:"execute"});
    expect(result?.ok).toBe(false);
    expect(project.workingManifest.services[0].replicas).toBe(3);
    expect(db().deployments).toHaveLength(0);
  });
  it("refuses a deployment plan with a mismatched same-workspace project/environment pair",async()=>{
    const {runAction}=await import("@/lib/actions/core");
    const project=db().projects[1];
    project.workspaceId="ws-a";
    const {plan}=await runAction("deploy.plan",scope,{projectId:project.id,environmentId:"env-a"},{mode:"plan"});
    expect(plan?.blocked).toMatch(/environment does not belong/);
    expect(db().deployments).toHaveLength(0);
  });
});
