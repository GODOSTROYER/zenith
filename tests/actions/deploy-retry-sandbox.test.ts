import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import {snapshotRequestedPlacement} from "@/lib/view/recorded-deployment-target";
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
  // Model the genuine request-time row. Legacy attempts did not persist a target and must not be retried.
  Object.assign(q.deployment(stopped.id)!,{requestedPlacement:snapshotRequestedPlacement(stopped,"w",q.project("p"),q.environment("e")!,q.revision("r1")!,db().connections)});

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
    const unavailable="The selected deployment is not available in this project and environment.";
    expect((await plan({...ctx,workspaceId:"other"})).plan?.blocked).toBe(unavailable);
    expect((await plan({...ctx,environmentId:"another"})).plan?.blocked).toBe(unavailable);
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
    expect(decision.result?.error).toContain("recorded revision changed");
    expect(q.deployment(id)?.status).toBe("awaiting_approval");
  });
});

describe("exact original local placement is required for a retry and its approval",()=>{
  it("only regards the immutable request as historical evidence; a current healthy Sandbox alone is insufficient", async()=>{
    const d=q.deployment(stopped.id)!, receipt=d.requestedPlacement!;
    for(const [change,expected] of [
      [undefined,"not recorded"],
      [{...receipt,workspaceId:"elsewhere"},"not recorded"],
      [{...receipt,deploymentId:"another"},"not recorded"],
      [{...receipt,provider:"aws",region:"us-east-1",targetRecordId:"previous-customer-cloud"},"local Sandbox"],
      [{...receipt,region:"other-local-region"},"no longer matches"],
      [{...receipt,targetRecordId:"previous-sandbox"},"no longer matches"],
    ] as const){
      Object.assign(d,{requestedPlacement:change});
      expect((await plan()).plan?.blocked).toContain(expected);
      expect((await exec()).result).toMatchObject({ok:false,error:expect.stringContaining(expected)});
    }
    Object.assign(d,{requestedPlacement:receipt,executor:"unrecognized-runtime"});
    expect((await plan()).plan?.blocked).toContain("local Sandbox");
    expect((await exec()).result?.ok).toBe(false);
    expect(db().deployments.map(run=>run.id)).toEqual([stopped.id]);
  });
  it("withdraws a positive local plan after sandbox reassignment, subsequent revocation or membership loss",async()=>{
    const v=q.environment("e")!,c=q.connection("s")!,copy={...c,id:"sandbox-b"};
    expect((await plan()).plan?.blocked).toBeUndefined();
    db().connections.push(copy);v.connectionId=copy.id;
    expect((await exec()).result?.error).toContain("no longer matches");v.connectionId=c.id;
    c.revokedAt=at;
    expect((await exec()).result?.error).toContain("local Sandbox");delete c.revokedAt;
    db().members.find(m=>m.id===editor.id)!.role="viewer";
    expect((await exec()).result?.ok).toBe(false);
    expect(db().deployments).toHaveLength(1);
  });
  it("does not infer an editor from an absent, duplicate, other-workspace or integration identity",async()=>{
    const {sandboxRetryGate}=await import("@/lib/actions/defs/retry-sandbox-guard");
    const env=q.environment("e")!,d=q.deployment(stopped.id)!;
    vi.stubEnv("ZENITH_DEMO_MODE","0");
    try{
      const ed=db().members.find(m=>m.id===editor.id)!;
      db().members.push({...ed,role:"admin"});
      expect(sandboxRetryGate(ctx,d,env,"retry")?.code).toBe("editor-required");
      db().members.splice(0,db().members.length,{...ed,workspaceId:"other"});
      for(const id of [editor.id,"local"])
        expect(sandboxRetryGate({...ctx,actor:{...editor,id}},d,env,"retry")?.code).toBe("editor-required");
      db().members.push({...ed,workspaceId:ctx.workspaceId});
      expect(sandboxRetryGate({...ctx,actor:{...editor,type:"navigator"}},d,env,"retry")?.code).toBe("editor-required");
    }finally{vi.unstubAllEnvs();}
  });
  it("requires the stopped parent and pending child to share the exact saved local origin at production approval",async()=>{
    const pending=await exec();expect(pending.result?.ok).toBe(true);
    const id=(pending.result!.data as {deploymentId:string}).deploymentId,original=q.deployment(stopped.id)!;
    Object.assign(original,{requestedPlacement:undefined});
    const denied=await runAction("deploy.approve",{...ctx,actor:owner},{deploymentId:id},{mode:"execute"});
    expect(denied.result?.error).toContain("not recorded");expect(q.deployment(id)?.status).toBe("awaiting_approval");
    expect(db().deployments).toHaveLength(2);
  });
  it("an inconsistent stored local retry cannot transition into a provider workflow at review or confirmation",async()=>{
    const pending=await exec();expect(pending.result?.ok).toBe(true);
    const id=(pending.result!.data as {deploymentId:string}).deploymentId,row=q.deployment(id)!;
    row.executor="workflow";row.operationId="recorded-foreign-path";
    const cloud=vi.fn(()=>{throw Error("No external calls permitted");});vi.stubGlobal("fetch",cloud);
    try{
      const review=await runAction("deploy.approve",{...ctx,actor:owner},{deploymentId:id},{mode:"plan"});
      const result=await runAction("deploy.approve",{...ctx,actor:owner},{deploymentId:id},{mode:"execute"});
      expect(review.plan?.blocked).toContain("local Sandbox");
      expect(result.result?.error).toContain("local Sandbox");expect(row.status).toBe("awaiting_approval");
      expect(cloud).not.toHaveBeenCalled();
    }finally{vi.unstubAllGlobals();}
  });
});
