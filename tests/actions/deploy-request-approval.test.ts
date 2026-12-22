import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import type { Actor, Environment, Project, Workspace } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

const storePath = tempDataDir("zenith-approval-request-");
const race = vi.hoisted(() => ({ atEngine: undefined as undefined | (() => void) }));
vi.mock("@/lib/actions/defs/_engine", async (original) => {
  const actual = await original<typeof import("@/lib/actions/defs/_engine")>();
  return {
    ...actual,
    getEngine: async () => {
      race.atEngine?.();
      return actual.getEngine();
    },
  };
});

const { db, q, resetDb } = await import("@/lib/db/store");
const { contentHash, emptyManifest } = await import("@/lib/domain/types");
const { runAction } = await import("@/lib/actions/core");
await import("@/lib/actions/defs");
const now = "2026-11-01T00:00:00.000Z";
const ws = (id: string): Workspace => ({id,slug:id,createdAt:now,name:id});
const member = (id: string, workspaceId: string, role: "editor"|"admin"|"viewer") => ({id,workspaceId,role,name:id,email:id+"@test.invalid"});
const project = (id: string, workspaceId: string): Project => ({
  id, workspaceId, name:id, slug:id, origin:{type:"blank"}, createdAt:now,
  workingManifest: {...emptyManifest(),services:[{
    id:"web", name:"web", kind:"web", ownership:"managed", source:{type:"image",image:"local:loaded"}, size:"small", replicas:1, port:3000, env:[],
  }]},
});
const environment = (id: string, projectId: string, connectionId: string): Environment => ({
  id,projectId,connectionId, name:"production", class:"production",createdAt:now,baseDomain:"test.invalid",region:"local",
  policies:{approvalRequired:true,allowStatefulDeletion:false},
});
const actor = (id: string, type: Actor["type"] = "user"): Actor => ({id, type, name:id});
const ctx = (over: Partial<ActionContext> = {}): ActionContext => ({workspaceId:"a",projectId:"pa",environmentId:"ea",actor:actor("editor"),...over});
const input = () => ({
  reviewedManifestHash:contentHash(q.project("pa")!.workingManifest),reviewedRevisionId:null,reviewedConnectionId:"ca",
});
const run = async (over: Partial<ActionContext> = {}, reviewed = input()) =>
  (await runAction("deploy.requestApproval",ctx(over),reviewed,{mode:"execute"})).result!;
const resultId = (r:{data?:unknown}) => (r.data as {deploymentId:string}).deploymentId;

beforeEach(() => {
  race.atEngine = undefined;
  resetDb({
    workspaces:[ws("a"),ws("b")],
    members:[member("owner","a","admin"),member("editor","a","editor"),member("view","a","viewer"),member("root-b","b","admin")],
    projects:[project("pa","a"),project("pb","b"),project("pa2","a")],
    environments:[environment("ea","pa","ca"),environment("eb","pb","cb"),environment("ea2","pa2","ca")],
    connections:[
      { id:"ca",workspaceId:"a",provider:"sandbox",label:"Local",region:"local",status:"healthy",grantedPermissions:[],createdAt:now },
      { id:"cb",workspaceId:"b",provider:"sandbox",label:"Foreign",region:"local",status:"healthy",grantedPermissions:[],createdAt:now },
    ],
  });
});

describe("standalone local approval request", () => {
  it("parks a single durable Sandbox revision with no lease or running steps, including simultaneous requests", async () => {
    const [a,b] = await Promise.all([run(),run()]);
    expect(a.ok, a.error).toBe(true);
    expect(b.ok, b.error).toBe(true);
    expect(resultId(a)).toBe(resultId(b));
    expect(db().revisions).toHaveLength(1);
    expect(db().deployments).toHaveLength(1);
    expect(q.deployment(resultId(a))).toMatchObject({ status:"awaiting_approval", steps:expect.any(Array), actor:actor("editor") });
    expect(q.deployment(resultId(a))?.steps.every(step => step.status === "pending")).toBe(true);
    expect(q.environment("ea")?.activeDeploymentId).toBeUndefined();
    expect(q.environment("ea")?.deployedRevisionId).toBeUndefined();
    const durable = JSON.parse(fs.readFileSync(path.join(storePath,"state.json"),"utf8"));
    expect(durable.revisions).toHaveLength(1);
    expect(durable.deployments).toMatchObject([{id:resultId(a),status:"awaiting_approval",
      requestedPlacement:{source:"request-v1",workspaceId:"a",projectId:"pa",environmentId:"ea",deploymentId:resultId(a),provider:"sandbox"}}]);
  });

  it("refuses foreign or mismatched environment, Viewer and Navigator without writing a revision", async () => {
    for (const over of [
      {environmentId:"eb"}, {environmentId:"ea2"}, {projectId:"pb"}, {environmentId:undefined},
      {actor:actor("view")}, {actor:actor("editor","navigator"),autonomy:"approve"},
    ] satisfies Partial<ActionContext>[]) expect((await run(over)).ok).toBe(false);
    expect(db().revisions).toEqual([]);
    expect(db().deployments).toEqual([]);
  });

  it("refuses a changed policy, non-Sandbox provider, or stale reviewed draft without applying", async () => {
    const reviewed = input();
    q.environment("ea")!.policies.approvalRequired = false;
    expect((await run({},reviewed)).error).toContain("no longer requires approval");
    q.environment("ea")!.policies.approvalRequired = true;
    q.connection("ca")!.provider = "aws";
    expect((await run({},reviewed)).error).toContain("Sandbox");
    q.connection("ca")!.provider = "sandbox";
    q.project("pa")!.workingManifest.services[0].replicas = 2;
    expect((await run({},reviewed)).error).toContain("changed after review");
    expect(db().revisions).toEqual([]);
    expect(db().deployments).toEqual([]);
  });

  it("rechecks policy and membership after preparatory awaits, before staging either row", async () => {
    race.atEngine = () => { q.environment("ea")!.policies.approvalRequired = false; };
    expect((await run()).error).toContain("no longer requires approval");
    race.atEngine = () => { db().members.find((member) => member.id === "editor")!.role = "viewer"; };
    q.environment("ea")!.policies.approvalRequired = true;
    expect((await run()).error).toContain("must request approval");
    expect(db().revisions).toEqual([]);
    expect(db().deployments).toEqual([]);
    expect(q.environment("ea")?.activeDeploymentId).toBeUndefined();
  });

  it.each(["draft", "requester access", "environment policy"] as const)("does not release an old request if %s changed", async (kind) => {
    const r = await run();
    expect(r.ok,r.error).toBe(true);
    if (kind === "draft") q.project("pa")!.workingManifest.services[0].replicas = 2;
    else if (kind === "requester access") db().members.find((member) => member.id === "editor")!.role = "viewer";
    else q.environment("ea")!.policies.approvalRequired = false;
    const approval = await runAction("deploy.approve",ctx({actor:actor("owner")}),{deploymentId:resultId(r)},{mode:"execute"});
    expect(approval.result?.ok).toBe(false);
    expect(q.deployment(resultId(r))?.status).toBe("awaiting_approval");
    expect(q.environment("ea")?.activeDeploymentId).toBeUndefined();
  });
});
