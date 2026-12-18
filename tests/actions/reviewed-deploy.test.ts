import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext } from "@/lib/actions/core";
import type { Revision } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-reviewed-deploy-", { fast: true });
const { runAction } = await import("@/lib/actions/core");
const { db, q, resetDb, flushPendingAsync } = await import("@/lib/db/store");
const { contentHash } = await import("@/lib/domain/hash");
const { engine } = await import("@/lib/engine/engine");
const { reviewedRevisionId } = await import("@/lib/actions/defs/reviewed-deploy");
await import("@/lib/actions/defs");

const ctx: ActionContext = { workspaceId: "review-ws", actor: { type: "user", id: "casey", name: "Casey" } };
let projectId: string, environmentId: string;
const scope = () => ({ ...ctx, projectId, environmentId });
const project = () => q.project(projectId)!;
const env = () => q.environment(environmentId)!;
const apply = async (token?: string) => (await runAction("deploy.apply", scope(), token ? { reviewedToken: token } : {}, { mode: "execute" })).result!;
const plan = async (overrides = {}) => (await runAction("deploy.plan", scope(), {
  expectedDraftHash: contentHash(project().workingManifest), expectedDeployedRevisionId: env().deployedRevisionId ?? null,
  expectedConnectionId: env().connectionId, expectedEnvironmentHash: contentHash(env()), ...overrides,
}, { mode: "plan" })).plan!;
async function reviewedToken() {
  const p = await plan();
  expect(p.blocked).toBeUndefined();
  expect(p.reviewedDeployment?.token).toMatch(/^[0-9a-f]{64}$/);
  return p.reviewedDeployment!.token;
}
beforeEach(async () => {
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  resetDb({
    workspaces: [{ id: ctx.workspaceId, name: "Rehearsal", slug: "rehearsal", createdAt: "2026-12-01T00:00:00Z" }],
    members: [{ id: "casey", workspaceId: ctx.workspaceId, name: "Casey", email: "casey@example.test", role: "admin" }],
  });
  const made = (await runAction("project.applyBlueprint", ctx, { blueprint: "internal-tool", name: "Portfolio" }, { mode: "execute" })).result!;
  expect(made.ok).toBe(true);
  ({ projectId, environmentId } = made.data as { projectId: string; environmentId: string });
  env().policies.approvalRequired = true; // Sandbox only; park, never send to a provider.
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe("guided review and durable local intent", () => {
  it("refuses a card from an obsolete draft, connection or baseline before issuing a receipt", async () => {
    for (const changed of [{ expectedDraftHash: "older" }, {expectedDeployedRevisionId: "previous"}, {expectedConnectionId: "previous"}, {expectedEnvironmentHash: "11111111"}, {expectedReviewToken: "a".repeat(64)}]) {
      const result = await plan(changed);
      expect(result.blocked).toContain("Reload"); expect(result.reviewedDeployment).toBeUndefined();
    }
    expect(db().revisions).toHaveLength(0);
  });
  it.each(["manifest", "baseline", "target", "connection", "policy"] as const)("requires a fresh review after %s changes", async (kind) => {
    const token = await reviewedToken();
    if (kind === "manifest") project().workingManifest.services[0].name = "new-name";
    if (kind === "baseline") env().deployedRevisionId = "updated";
    if (kind === "target") env().region = "elsewhere";
    if (kind === "connection") q.connection(env().connectionId)!.region = "elsewhere";
    if (kind === "policy") env().policies.budgetUsdMonthly = 40;
    expect((await apply(token)).error).toMatch(/changed after review/);
    expect(db().deployments).toHaveLength(0); expect(db().revisions).toHaveLength(0);
  });
  it("does not accept an unreviewed apply in the beta", async () => {
    expect((await apply()).error).toMatch(/unreviewed apply/); expect(db().revisions).toHaveLength(0);
  });
  it("recovers the same recorded deployment after a lost response and store reload without a client key", async () => {
    const token = await reviewedToken();
    const start = vi.spyOn(engine, "start");
    const first = await apply(token);
    expect(first.ok).toBe(true);
    const receipt = first.data as { deploymentId: string; revisionId: string };
    expect(q.deployment(receipt.deploymentId)!.status).toBe("awaiting_approval");
    await flushPendingAsync();
    delete (globalThis as typeof globalThis & { __zenithDb?: unknown }).__zenithDb; // reopen disk, no in-memory action key at all
    const recovered = await apply(token);
    expect(recovered.data).toMatchObject({ deploymentId: receipt.deploymentId, revisionId: receipt.revisionId, status: "awaiting_approval", resumed: true });
    expect(start).toHaveBeenCalledTimes(1); expect(db().deployments).toHaveLength(1); expect(db().revisions).toHaveLength(1);
  });
  it("does not re-dispatch when the revision reservation survived but the start acknowledgement did not", async () => {
    const token = await reviewedToken();
    const start = vi.spyOn(engine, "start").mockRejectedValueOnce(new Error("Synthetic interruption before record acknowledgement"));
    expect((await apply(token)).ok).toBe(false);
    await flushPendingAsync(); delete (globalThis as typeof globalThis & { __zenithDb?: unknown }).__zenithDb;
    const result = await apply(token);
    expect(result).toMatchObject({ ok: false, data: { revisionId: reviewedRevisionId(ctx.workspaceId, projectId, environmentId, token) } });
    expect(result.summary).toMatch(/unconfirmed/); expect(start).toHaveBeenCalledOnce(); expect(db().deployments).toHaveLength(0);
  });
  it("handles two ordinary simultaneous confirms with one recorded Sandbox start", async () => {
    const token = await reviewedToken();
    const start = vi.spyOn(engine, "start");
    const outcomes = await Promise.all([apply(token), apply(token)]);
    const ids = outcomes.map(o => (o.data as { deploymentId: string }).deploymentId);
    expect(new Set(ids).size).toBe(1); expect(start).toHaveBeenCalledOnce();
  });
  it("blocks AWS before proposing anything and retains existing deployment metadata", async () => {
    const token = await reviewedToken();
    const conn = q.connection(env().connectionId)!;
    conn.provider = "aws"; conn.platformConnectionId = "offline-fixture";
    const start = vi.spyOn(engine, "start");
    expect((await plan()).blocked).toMatch(/AWS apply is not enabled/);
    expect((await apply(token)).error).toMatch(/AWS apply is not enabled/);
    expect(start).not.toHaveBeenCalled(); expect(db().revisions).toHaveLength(0);
    const { startWorkflowDeployment } = await import("@/lib/bridge/deploy");
    const directly = await startWorkflowDeployment({ ctx: scope(), env: env(), revision: { id: "fixture" } as Revision,
      changeset: { items: [], totalCostDeltaUsd: 0, projectedMonthlyUsd: 0, warnings: [] }, changeSummary: "offline fixture" });
    expect(directly.error).toMatch(/AWS apply is not enabled/);
  });
  it("does not admit hosted file-store or shared product-store rehearsal as durable", async () => {
    vi.stubEnv("ZENITH_SERVERLESS", "1");
    expect((await plan()).blocked).toMatch(/single-writer/);
    expect((await apply()).error).toMatch(/single-writer/);
    expect(db().revisions).toHaveLength(0);
  });
});

it("does not treat a product-held intent as a dispatchable workflow outside the beta profile either", async () => {
  const { beginWorkflow, approveWorkflowDeployment, cancelWorkflowDeployment, workflowApprovalPlan } = await import("@/lib/bridge/lifecycle");
  const held = {
    id:"held", projectId:"portfolio", environmentId:"beta", revisionId:"reserved", status:"planning" as const,
    executor:"workflow" as const, guidedReviewHeld:true, steps:[], outputs:[], changeSummary:"Held", estCostDeltaUsd:0,
    actor:ctx.actor, createdAt:"2026-12-01T00:00:00Z",
  };
  vi.stubEnv("ZENITH_BETA_PROFILE", "off");
  const outcomes = await Promise.all([beginWorkflow(ctx, held), approveWorkflowDeployment(ctx, held),
    cancelWorkflowDeployment(ctx, held)]);
  for (const outcome of outcomes) expect(outcome).toMatchObject({ok:false,data:{deploymentId:"held",revisionId:"reserved",status:"held"}});
  expect((await workflowApprovalPlan(ctx, held)).blocked).toMatch(/No platform workflow has been released/);
});
