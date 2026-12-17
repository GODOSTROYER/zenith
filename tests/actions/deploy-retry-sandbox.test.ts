import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import type { Deployment, Manifest } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-sandbox-retry-", { fast: true });
const { runAction } = await import("@/lib/actions/core");
const { db, q, resetDb } = await import("@/lib/db/store");
const { emptyManifest } = await import("@/lib/domain/types");
await import("@/lib/actions/defs");

const at = "2026-12-17T04:00:00.000Z";
const editor = { id: "ed", name: "Editor", type: "user" } as const;
const owner = { id: "admin", name: "Admin", type: "user" } as const;
const ctx: ActionContext = { projectId: "p", workspaceId: "w", environmentId: "e", actor: editor };
const service = (name: string) => ({
  id: name, name, kind: "web" as const, source: { type: "image" as const, image: "node:20" }, size: "small" as const,
  replicas: 1, port: 8080, env: [], ownership: "managed" as const,
});
const snapshot: Manifest = { ...emptyManifest(), services: [service("recorded-api")] };
const draft: Manifest = { ...emptyManifest(), services: [service("different-draft")] };
const stopped: Deployment = {
  id: "stopped", projectId: "p", environmentId: "e", revisionId: "r1", status: "failed", changeSummary: "Previous deployment",
  steps: [{ id: "s", seq: 1, phase: "prepare", title: "Build", targetId: "", status: "failed" }],
  outputs: [], estCostDeltaUsd: 0, actor: editor, createdAt: at, endedAt: at,
};

beforeEach(() => {
  resetDb({
    workspaces: [{ id:"w",name:"Workspace",slug:"workspace",createdAt:at }],
    members: [
      { id:editor.id,workspaceId:"w",name:editor.name,email:"editor@example.test",role:"editor" },
      { id:owner.id,workspaceId:"w",name:owner.name,email:"owner@example.test",role:"admin" },
      { id:"viewer",workspaceId:"w",name:"Viewer",email:"viewer@example.test",role:"viewer" },
    ],
    projects: [{ id:"p",workspaceId:"w",name:"Project",slug:"project",workingManifest:structuredClone(draft),createdAt:at,origin:{type:"blank"} }],
    environments: [{ id:"e",projectId:"p",name:"Production sandbox",class:"production",connectionId:"s",region:"local-1",
      policies:{ approvalRequired:true, allowStatefulDeletion:false },baseDomain:"demo.test",createdAt:at }],
    connections: [{ id:"s",workspaceId:"w",provider:"sandbox",label:"Sandbox",region:"local-1",status:"healthy",createdAt:at,grantedPermissions:[] }],
    revisions: [{ id:"r1",projectId:"p",number:1,manifest:structuredClone(snapshot),message:"Record",createdAt:at,author:editor }],
    deployments: [structuredClone(stopped)],
  });
});

const input = { deploymentId: stopped.id };
const exec = (context = ctx, idempotencyKey?: string) => runAction("deploy.retry", context, input, { mode:"execute", idempotencyKey });
const plan = (context = ctx) => runAction("deploy.retry", context, input, { mode:"plan" });

describe("immutable retries on a local Sandbox", () => {
  it("runs the same snapshot and never the new draft, parked for production approval", async () => {
    const review = await plan();
    expect(review.plan?.blocked).toBeUndefined();
    expect(review.plan).toMatchObject({ requiresApproval:true, requiredRole:"editor" });
    expect(db().deployments).toHaveLength(1);
    const first = await exec(ctx,"exact-attempt");
    expect(first.result?.ok, first.result?.error).toBe(true);
    expect(first.result?.data).toMatchObject({ revisionId:"r1", retryOf:"stopped", status:"awaiting_approval", simulated:true });
    const id=(first.result?.data as {deploymentId:string}).deploymentId;
    expect(q.deployment(id)?.steps.some(s=>s.targetId==="recorded-api")).toBe(true);
    expect(q.deployment(id)?.steps.some(s=>s.targetId==="different-draft")).toBe(false);
    expect(q.project("p")?.workingManifest.services[0].name).toBe("different-draft");
    expect(db().revisions).toHaveLength(1);
    const replay=await exec(ctx,"exact-attempt");
    expect(replay.result).toEqual(first.result);
    expect(db().deployments).toHaveLength(2);
    expect((await runAction("deploy.approve",ctx,{deploymentId:id},{mode:"execute"})).result?.ok).toBe(false);
    expect(q.deployment(id)?.status).toBe("awaiting_approval");
  });

  it("admits at most one racer and refuses a retry after a new deployment intervenes", async () => {
    const pair=await Promise.all([exec(),exec()]);
    expect(pair.filter(x=>x.result?.ok), pair.map(x=>x.result?.error).join(" | ")).toHaveLength(1);
    expect(pair.find(x=>!x.result?.ok)?.result?.error).toContain("newer deployment");
    const id=(pair.find(x=>x.result?.ok)?.result?.data as {deploymentId:string}).deploymentId;
    db().deployments.push({...stopped,id:"later",createdAt:"2099-12-17T11:00:00Z",status:"succeeded"});
    const approval=await runAction("deploy.approve",{...ctx,actor:owner},{deploymentId:id},{mode:"execute"});
    expect(approval.result?.error).toContain("newer deployment");
    expect(q.deployment(id)?.status).toBe("awaiting_approval");
  });

  it("refuses foreign workspace or environment, viewer, and cloud attempts", async () => {
    expect((await plan({...ctx,workspaceId:"other"})).plan?.blocked).toContain("does not exist");
    expect((await plan({...ctx,environmentId:"another"})).plan?.blocked).toContain("selected project and environment");
    expect((await exec({...ctx,actor:{...editor,id:"viewer"}})).result?.error).toContain("role_denied");
    q.connection("s")!.provider="aws";
    expect((await plan()).plan?.blocked).toContain("local Sandbox connection");
    expect((await exec()).result?.ok).toBe(false);
    expect(db().deployments).toHaveLength(1);
  });

  it("rejects process-owned retry on serverless without creating a deployment", async () => {
    vi.stubEnv("ZENITH_SERVERLESS", "1");
    try {
      expect((await plan()).plan?.blocked).toContain("local Sandbox connection");
      expect((await exec()).result?.ok).toBe(false);
      expect(db().deployments).toHaveLength(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("revalidates approval after another revision becomes live", async () => {
    const pending=await exec();
    expect(pending.result?.ok, pending.result?.error).toBe(true);
    const id=(pending.result?.data as {deploymentId:string}).deploymentId;
    q.environment("e")!.deployedRevisionId="r2";
    const decision=await runAction("deploy.approve",{...ctx,actor:owner},{deploymentId:id},{mode:"execute"});
    expect(decision.result?.error).toContain("live revision changed");
    expect(q.deployment(id)?.status).toBe("awaiting_approval");
  });
});
