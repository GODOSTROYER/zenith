import { beforeEach, describe, expect, it } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-import-context-", { fast: true });
const { db, resetDb } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
await import("@/lib/actions/defs");

const context: ActionContext = { workspaceId: "w1", actor: { type: "user", id: "u1", name: "Owner" } };
beforeEach(() => { resetDb({
  workspaces: ["w1", "w2"].map((id) => ({ id, name: id, slug: id, createdAt: "2026-01-01" })),
  members: ["w1", "w2"].map((workspaceId) => ({ id: "u1", workspaceId, name: "Owner", email: "owner@example.test", role: "admin" })),
}); });

describe("project.create keeps the workspace reviewed before source import", () => {
  it("cannot use an expected workspace to pick a different tenant, even for its admin", async () => {
    const input = { name: "Portfolio", expectedWorkspaceId: "w2" };
    const plan = await runAction("project.create", context, input, { mode: "plan" });
    expect(plan.plan?.blocked).toContain("active workspace changed");
    const executed = await runAction("project.create", context, input, { mode: "execute" });
    expect(executed.result?.ok).toBe(false);
    expect(executed.result?.error).toContain("active workspace changed");
    expect(db().projects).toEqual([]);
    expect(db().environments).toEqual([]);
  });
  it.each([{ expectedWorkspaceId: "w1" }, {}])("accepts the current workspace and preserves unspecialized project creation", async (guard) => {
    const result = await runAction("project.create", context, { name: "Portfolio", withEnvironment: false, ...guard }, { mode: "execute" });
    expect(result.result?.ok).toBe(true);
    expect(db().projects).toMatchObject([{ workspaceId: "w1", slug: "portfolio" }]);
  });
});

describe("explicit GitHub project start",()=>{
 const input={name:"Portfolio",expectedWorkspaceId:"w1",expectedPrincipalId:"u1",startGithubImport:true};
 it("saves a resumable blank-project origin, sandbox, and scoped result, not a grant or deployment",async()=>{
  const r=await runAction("project.create",context,input,{mode:"execute"});
  expect(r.result).toMatchObject({ok:true,data:{workspaceId:"w1",principalId:"u1",slug:"portfolio"}});
  expect(db().projects[0]).toMatchObject({workspaceId:"w1",origin:{type:"blank",setup:"github"}});expect(db().environments[0]).toMatchObject({class:"sandbox"});
  expect(db().deployments).toHaveLength(0);expect(db().revisions).toHaveLength(0);
  const second=await runAction("project.create",context,input,{mode:"execute"});
  expect(second.result?.ok).toBe(false);expect(second.result?.error).toContain("already exists");expect(db().projects).toHaveLength(1);expect(db().environments).toHaveLength(1);
 });
 it.each(["other-actor","other-workspace","editor","manual-account","no-environment","no-expected-actor"])("doesn't save an import intent or environment for %s",async(kind)=>{
  if(kind==="editor")db().members[0].role="editor";
  const changed={...input,...(kind==="other-actor"?{expectedPrincipalId:"other"}:kind==="other-workspace"?{expectedWorkspaceId:"w2"}:kind==="manual-account"?{connectionId:"manual"}:kind==="no-environment"?{withEnvironment:false}:kind==="no-expected-actor"?{expectedPrincipalId:undefined}:{})};
  expect((await runAction("project.create",context,changed,{mode:"plan"})).plan?.blocked).toBeTruthy();
  expect((await runAction("project.create",context,changed,{mode:"execute"})).result?.ok).toBe(false);
  expect(db().projects).toHaveLength(0);expect(db().environments).toHaveLength(0);expect(db().connections).toHaveLength(0);
 });
});
