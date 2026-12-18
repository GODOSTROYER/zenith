import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ActionContext } from "@/lib/actions/core";
import type { SessionUser } from "@/lib/auth/session";
import type { Environment, CloudConnection, Manifest, Member, Project, Revision, Workspace } from "@/lib/domain/types";
import { tempDataDir } from "../../_support/data-dir";

tempDataDir("zenith-planning-", { fast:true });
process.env.ZENITH_SERVERLESS = "1";
delete process.env.ZENITH_PLATFORM_DB;
process.env.NEXT_PUBLIC_SUPABASE_URL = "http://127.0.0.1:54321";
process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "test-publishable";
const caller = vi.hoisted(() => ({ user: null as SessionUser|null }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => caller.user }));
// Exercise the actual request/session/workspace/action routes without booting
// unrelated background migration, notification or provider infrastructure.
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/ops/admission", () => ({ beginRequest: async () => ({
  traceparent:"00-00000000000000000000000000000001-0000000000000001-01",
  bindWorkspace: async () => undefined,
  run: (fn: () => Promise<unknown>) => fn(), finish: () => {},
}), bindRequestWorkspace:async () => undefined }));

const { contentHash } = await import("@/lib/domain/types");
const { db, resetDb, q } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
const { registerProvider } = await import("@/lib/providers/types");
const { awsProvider } = await import("@/lib/providers/aws");
const { sandboxProvider } = await import("@/lib/providers/sandbox/provider");
await import("@/lib/actions/defs/env");
await import("@/lib/actions/defs/reviewed-draft");
const { GET: prices } = await import("@/app/api/environments/[id]/planning-estimates/route");
const { GET: drift } = await import("@/app/api/environments/[id]/drift/route");
const { GET: bundle } = await import("@/app/api/environments/[id]/export/route");
const { GET: newEnvQuote } = await import("@/app/api/projects/[id]/environment-estimate/route");
const { GET: bootstrap } = await import("@/app/api/bootstrap/route");
const { appendCatalogShape } = await import("@/lib/planning/catalog-graph");
const { environmentCopyHash } = await import("@/lib/view/env-recovery-create");
const { revertDraftNode, v2DraftMetadataChanged } = await import("@/lib/planning/reviewed-draft");

const now = "2026-12-15T12:00:00Z";
const user: SessionUser = { id: "user-ada", name: "Ada", email: "ada@example.test" };
const ctx: ActionContext = { workspaceId: "ws-a", actor: { type:"user", id: user.id, name: user.name }, projectId:"atlas", environmentId:"env-a" };
function system(replicas = 1, name = "web"): Manifest {
  return { version: 1,
    services: [{ id:"svc", name, kind:"web", size:"small", ownership:"managed", replicas, port:3000, source:{type:"image",image:"registry.example.test/project/web:1"}, env:[] }],
    resources:[{id:"db",name:"postgres",kind:"postgres",ownership:"managed",size:"small",config:{}}],
    routes:[],bindings:[{id:"bind",from:"svc",to:"db",capability:"sql"}],
  };
}
const workspace = (id: string): Workspace => ({ id, name:id,slug:id,createdAt:now });
const member = (role: Member["role"]): Member => ({ ...user, workspaceId:"ws-a", role });
const project = (id: string, workspaceId: string): Project => ({ id, workspaceId, name:id, slug:id, workingManifest:system(3,"api"), origin:{type:"blank"}, createdAt:now });
const connection = (workspaceId: string): CloudConnection => ({ id:`connection-${workspaceId}`, workspaceId, provider:"aws", label:"Cloud connection", region:"us-east-1", status:"healthy", grantedPermissions:[], createdAt:now });
const env = (id: string, projectId: string, workspaceId: string, deployedRevisionId?: string): Environment => ({
  id, projectId, deployedRevisionId, connectionId:`connection-${workspaceId}`, name:"staging", class:"staging", baseDomain:`${id}.example.test`,
  region:"us-east-1", createdAt:now, policies:{approvalRequired:false,allowStatefulDeletion:false},
});
const rev = (id: string, projectId: string): Revision => ({ id, projectId, number:1, manifest:system(), message:"First revision", author:ctx.actor, createdAt:now });
const currentHash = () => contentHash(q.project("atlas")!.workingManifest);
const call = (handler: typeof prices, id: string, route: string, query: Record<string,string> = {}) =>
  handler(new NextRequest(`http://localhost/api/${route}?${new URLSearchParams(query)}`), { params: Promise.resolve({id}) });
const apply = (input: Record<string,unknown>, mode: "plan"|"execute" = "execute") =>
  runAction("project.editReviewedDraft",ctx,{projectId:"atlas",environmentId:"env-a",expectedHash:currentHash(),...input},{mode});

beforeEach(() => {
  registerProvider(awsProvider);
  registerProvider(sandboxProvider);
  caller.user=user;
  resetDb({
    workspaces:[workspace("ws-a"),workspace("ws-b")], members:[member("editor")],
    projects:[project("atlas","ws-a"),project("sibling","ws-a"),project("foreign","ws-b")],
    environments:[env("env-a","atlas","ws-a","rev-a"),env("empty-a","atlas","ws-a"),env("env-sibling","sibling","ws-a","rev-sibling"),env("env-b","foreign","ws-b","rev-b")],
    connections:[connection("ws-a"),connection("ws-b")], revisions:[rev("rev-a","atlas"),rev("rev-sibling","sibling"),rev("rev-b","foreign")],
  });
});

describe("authenticated planning reads", () => {
  it("reads the draft and the deployed revision as different real exports with mapped real declarations, not guesses", async () => {
    const root="environments/env-a/export";
    const source = {source:"working",expectedHash:currentHash()};
    const [deployed, draft, addresses] = await Promise.all([
      call(bundle,"env-a",root), call(bundle,"env-a",root,source), call(bundle,"env-a",root,{...source,view:"addresses"}),
    ]);
    expect(deployed.status).toBe(200); expect(draft.status).toBe(200);
    expect((await deployed.json()).source.kind).toBe("revision");
    const preview = await draft.json();
    expect(preview.source.kind).toBe("working");
    expect(preview.files.find((r: {path:string})=>r.path==="ecs.tf").content).toContain('resource "aws_ecs_service" "api"');
    expect(await addresses.json()).toMatchObject({addresses:{svc:"aws_ecs_service.api",db:"aws_db_instance.postgres"}});
    expect((await call(bundle,"env-a",root,{...source,expectedHash:"old"})).status).toBe(409);
  });

  it("refuses a foreign persisted project id that also happens to be a local project slug", async () => {
    q.project("atlas")!.slug = "foreign";
    // Use a local connection in the broken foreign record so default
    // connection scoping cannot conceal an incorrect project lookup.
    q.environment("env-b")!.connectionId = "connection-ws-a";
    for (const [route, suffix] of [[bundle,"export"],[drift,"drift"],[prices,"planning-estimates"]] as const) {
      const foreign = await call(route,"env-b",`environments/env-b/${suffix}`);
      const absent = await call(route,"not-an-environment",`environments/not-an-environment/${suffix}`);
      expect(foreign.status).toBe(404);
      expect(await foreign.json()).toEqual(await absent.json());
    }
  });

  it("prices actual sized snapshots and refuses a sibling or foreign revision", async () => {
    const root="environments/env-a/planning-estimates";
    const opts={kind:"sizes",node:"svc",expectedHash:currentHash()};
    const resized = await call(prices,"env-a",root,opts);
    expect(resized.status).toBe(200);
    expect((await resized.json()).prices).toHaveLength(4);
    const saved = await call(prices,"env-a",root,{kind:"revision",revision:"rev-a"});
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({revisionId:"rev-a",environmentId:"env-a",totalUsd:expect.any(Number),perNode:{svc:expect.any(Number)}});
    const refuses = await Promise.all(["rev-sibling","rev-b","missing"].map(revision=>call(prices,"env-a",root,{kind:"revision",revision})));
    for (const response of refuses) expect(response.status).toBe(404);
    expect(await refuses[0].json()).toEqual(await refuses[1].json());
    expect((await call(prices,"env-b","environments/env-b/planning-estimates",opts)).status).toBe(404);
  });

  it("does not offer placeholder prices for unsupported capabilities, and refuses foreign hosting quotes", async () => {
    const result = await call(prices,"env-a","environments/env-a/planning-estimates",{kind:"catalog",expectedHash:currentHash()});
    const {items}=await result.json();
    expect(items).toEqual(expect.arrayContaining([expect.objectContaining({itemId:"external-database",billedSeparately:true,monthlyUsd:null}),expect.objectContaining({itemId:"template-worker-queue",monthlyUsd:expect.any(Number)})]));
    expect(items.some((x:{itemId:string})=>x.itemId==="persistent-volume")).toBe(false);
    const target={connection:"connection-ws-a",region:"us-east-1",expectedHash:currentHash()};
    const good=await call(newEnvQuote,"atlas","projects/atlas/environment-estimate",target);
    expect(good.status).toBe(200);
    expect(await good.json()).toMatchObject({perNodeMonthlyUsd:{svc:expect.any(Number)},totalMonthlyUsd:expect.any(Number)});
    expect((await call(newEnvQuote,"atlas","projects/atlas/environment-estimate",{...target,connection:"connection-ws-b"})).status).toBe(404);
    expect((await call(newEnvQuote,"atlas","projects/atlas/environment-estimate",{...target,region:"synthetic-place"})).status).toBe(400);
  });

  it("requires real snapshot identity and masks every inline env/config value in dashboard previews", async () => {
    const graph=q.project("atlas")!.workingManifest;
    graph.services[0].env.push({key:"APP_TOKEN",value:"fixture-inline-token"},{key:"LOG_LEVEL",value:"fixture-arbitrary-value"});
    graph.resources[0].config.version="fixture-config-value";
    // The fixture's V1 graph/vault is data only. Both actual deployed and draft
    // provider previews are driven through the real route.
    const baseline = q.revision("rev-a")!;
    baseline.manifest = structuredClone(graph);
    const path = "environments/env-a/export";
    expect((await call(bundle,"env-a",path,{source:"working"})).status).toBe(400);
    expect((await call(bundle,"env-a",path,{source:"working",view:"addresses"})).status).toBe(400);
    expect((await call(bundle,"env-a",path,{source:"deployed",view:"preview",expectedRevisionId:"nope"})).status).toBe(409);
    const queries: Record<string,string>[] = [
      {source:"working",expectedHash:currentHash()},
      {source:"deployed",view:"preview",expectedRevisionId:baseline.id},
    ];
    for(const query of queries){
      const response = await call(bundle,"env-a",path,query);
      expect(response.status).toBe(200);
      const wire = await response.json();
      expect(wire.preview).toBe(true);
      expect(wire.previewNote).toContain("provider defaults may appear");
      const body=JSON.stringify(wire.files);
      for(const value of ["fixture-inline-token","fixture-arbitrary-value","fixture-config-value"]) expect(body).not.toContain(value);
      expect(body).toContain("hidden in preview");
    }
  });
});

describe("draft-only edits", () => {
  it("adds only the selected template, without deployment or source connections, and rejects a stale replay", async () => {
    const expectedHash=currentHash();
    const input={operation:"catalog-template",template:"template-worker-queue",image:"registry.example.test/project/worker:1",expectedHash};
    const plan=await apply(input,"plan");
    expect(plan.plan?.blocked).toBeUndefined();
    expect(currentHash()).toBe(expectedHash);
    expect(await apply(input)).toMatchObject({result:{ok:true}});
    const after=q.project("atlas")!.workingManifest;
    expect(after.services.map(s=>s.name)).toEqual(["api","worker"]);
    expect(after.bindings.map(b=>b.capability)).toEqual(["sql","queue_consume"]);
    expect(db().deployments).toHaveLength(0);
    expect(q.environment("env-a")!.deployedRevisionId).toBe("rev-a");
    expect((await apply(input)).result?.ok).toBe(false);
  });

  it("lodges a one-node undo on the draft only and refuses outdated baseline/foreign scopes", async () => {
    const input={operation:"revert-node",nodeId:"svc",expectedRevisionId:"bogus"};
    expect((await apply(input)).result?.ok).toBe(false);
    expect((await apply({...input,environmentId:"env-sibling",expectedRevisionId:"rev-sibling"})).result?.ok).toBe(false);
    expect((await apply({...input,expectedRevisionId:"rev-a"})).result?.ok).toBe(true);
    expect(q.project("atlas")!.workingManifest.services[0].replicas).toBe(1);
    expect(db().deployments).toHaveLength(0);
  });

  it("requires editor access and will not discard an entire shared draft from an undeployed environment while another runs", async () => {
    const initial=currentHash();
    const plan=await runAction("project.editReviewedDraft",{...ctx,environmentId:"empty-a"},{projectId:"atlas",environmentId:"empty-a",expectedHash:initial,operation:"discard",expectedRevisionId:null},{mode:"execute"});
    expect(plan.result?.ok).toBe(false);
    db().members[0].role="viewer";
    expect((await apply({operation:"discard",expectedRevisionId:"rev-a"})).result?.ok).toBe(false);
    expect(currentHash()).toBe(initial);
  });

  it("disallows a discard that would remove V2-only settings outside the review",async()=>{
    const project = q.project("atlas")!;
    project.workingManifest = {...system(),version:2,policies:{deletion:"deny",backup:"daily"}};
    expect(v2DraftMetadataChanged(project.workingManifest,{...system(),version:2})).toBe(true);
    expect((await apply({operation:"discard",expectedRevisionId:"rev-a"})).result?.ok).toBe(false);
    expect(project.workingManifest.version).toBe(2);
  });

  it("doesn't invent bindings for missing dependencies or replace existing names on input", () => {
    const standard=system(), broken=system(3,"api");
    broken.resources=[];broken.bindings=[];
    expect(()=>revertDraftNode(broken,standard,"svc")).toThrow(/dependency/);
    const merged=appendCatalogShape(standard,"template-web-app-database","registry.example.test/project/web:1")!;
    expect(merged.services[1].name).toBe("web-2");
    expect(merged.resources[1].name).toBe("postgres-2");
    expect(standard.services).toHaveLength(1);
  });
});

describe("source-aware environment creation", () => {
  it("ships the server's new-hosting policy without hiding this workspace's legacy connections", async () => {
    const operator = "10000000-0000-4000-8000-000000000001";
    caller.user = { ...user, id: operator };
    db().members[0].id = operator;
    db().connections.push({ ...connection("ws-a"), id: "legacy-azure", provider: "azure" });
    const read = (etag?: string) => bootstrap(new NextRequest("http://localhost/api/bootstrap",
      { headers: etag ? { "if-none-match": etag } : {} }), { params: Promise.resolve({}) });

    try {
      vi.stubEnv("ZENITH_BETA_PROFILE", "off");
      const ordinary = await read();
      expect(ordinary.status).toBe(200);
      expect(await ordinary.json()).toMatchObject({ awsPrivateBeta: false });

      vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
      vi.stubEnv("ZENITH_WAITLIST_ADMIN_IDS", operator);
      vi.stubEnv("ZENITH_WAITLIST_GATE_ENABLED", "1");
      const beta = await read(ordinary.headers.get("etag")!);
      expect(beta.status).toBe(200);
      expect(beta.headers.get("etag")).not.toBe(ordinary.headers.get("etag"));
      const boot = await beta.json();
      expect(boot.awsPrivateBeta).toBe(true);
      expect(boot.connections.map((c: CloudConnection) => c.id)).toEqual(["connection-ws-a", "legacy-azure"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("copies reviewed settings to staging, not a production class, deployment, permission grant or source data", async () => {
    const source = q.environment("env-a")!;
    source.class = "production";
    source.policies = { approvalRequired:true, allowStatefulDeletion:true, budgetUsdMonthly:500 };
    const input = { projectId:"atlas", name:"preview-copy", copySource:{environmentId:source.id,expectedSettingsHash:environmentCopyHash(source)} };
    const execute = (value: typeof input) => runAction("env.create", ctx, value, {mode:"execute"});
    const contrast=await execute({...input,copySource:{...input.copySource,environmentId:"env-sibling"}});
    expect(contrast.result?.ok).toBe(false);
    source.policies.budgetUsdMonthly = 700;
    expect((await execute(input)).result?.ok).toBe(false);
    const result=await execute({...input,copySource:{...input.copySource,expectedSettingsHash:environmentCopyHash(source)}});
    expect(result.result?.ok).toBe(true);
    const created=q.environment((result.result?.data as {environmentId:string}).environmentId)!;
    expect(created).toMatchObject({projectId:"atlas",class:"staging",connectionId:source.connectionId,region:source.region,
      policies:{approvalRequired:true,allowStatefulDeletion:false,budgetUsdMonthly:700}});
    expect(created.deployedRevisionId).toBeUndefined();
    expect(db().deployments).toHaveLength(0);
  });
});
