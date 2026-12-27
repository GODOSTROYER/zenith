/** What a GitHub import still needs stops a new deployment on the server. Real actions, broker and import records (PGlite); the workflow gateway is a fake. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionResult } from "@/lib/actions/core";
import { tempDataDir } from "../_support/data-dir";
import { awsAllowed } from "../_support/aws-target";
tempDataDir("zenith-github-gate-", { fast: true });
const { ctx, seed, ready } = await import("./support");
const { db, q } = await import("@/lib/db/store");
const { runAction } = await import("@/lib/actions/core");
const { ensureEngine } = await import("@/lib/engine/engine");
const { setBridgeDepsForTests } = await import("@/lib/bridge/deps");
const { approveWorkflowDeployment } = await import("@/lib/bridge/lifecycle");
const { createBroker, setPlatformBrokerForTests } = await import("@/lib/capabilities/platform");
const { productRoleResolver, productScopeResolver } = await import("@/lib/capabilities/product-adapters");
const { makeHarness, scriptedEngine, allowDecision, requireApproval, closeSharedPgliteAfterAll } = await import("../capabilities/support");
const { confirmImports, connectRepository, loseRepository } = await import("../_support/github-import");
closeSharedPgliteAfterAll();
await import("@/lib/actions/defs");

type PlatformHolder = { __zenithPlatformDb?: Promise<unknown> };
const store = globalThis as PlatformHolder;
let h: Awaited<ReturnType<typeof makeHarness>>;
const gateway = { startDeploy: vi.fn(async () => ({ started: true })), signalApproval: vi.fn(async () => ({ delivered: true as const })), cancelOperation: vi.fn(async () => ({ delivered: true as const })) };
const project = () => q.project(ctx.projectId!)!;
const web = () => project().workingManifest.services[0];
const exec = async (action: string, input: unknown = {}): Promise<ActionResult> => (await runAction(action, ctx, input, { mode: "execute" })).result!;
const plan = async (action: string) => (await runAction(action, ctx, {}, { mode: "plan" })).plan!;
const source = { type: "git" as const, repo: "https://github.com/acme/web", ref: "c".repeat(40), dockerfile: "Dockerfile" };
/** Nothing may be left behind by a refusal: no revision, no deployment, no start. */
const nothingStarted = () => { expect(db().deployments).toHaveLength(0); expect(db().revisions).toHaveLength(1); expect(gateway.startDeploy).not.toHaveBeenCalled(); };
async function refusedEverywhere(text: string) {
  for (const action of ["deploy.plan", "deploy.apply"]) expect((await plan(action)).blocked).toContain(text);
  expect(await exec("deploy.apply")).toMatchObject({ ok: false, error: expect.stringContaining(text) });
  nothingStarted();
}

beforeEach(async () => {
  vi.clearAllMocks();
  seed(); ensureEngine();
  h = await makeHarness({ kind: "pglite", engine: scriptedEngine("github-gate", () => allowDecision()) });
  await h.db!.query("delete from platform.github_import_acknowledgements"); await h.db!.query("delete from platform.github_source_bindings");
  store.__zenithPlatformDb = Promise.resolve(h.db);
  setPlatformBrokerForTests(createBroker({ ...h.deps, scopes: productScopeResolver(), roles: productRoleResolver() }));
  setBridgeDepsForTests({ workflows: gateway, readiness: async () => ready, platformConnection: async () => ({ status: "verified" as const }), ...awsAllowed,
    browserSession: async (c) => ({ method: "browser_session", subject: c.actor.id, verifiedAtMs: Date.now() }) });
  web().source = { ...source };
});
afterEach(() => { delete store.__zenithPlatformDb; setBridgeDepsForTests(null); setPlatformBrokerForTests(null); vi.restoreAllMocks(); });

describe("a new deployment of a GitHub import", () => {
  it("waits for the confirmation, and starts once it is given", async () => {
    await refusedEverywhere("Review what Zenith is unsure about in web");
    await confirmImports(h.db!, project());
    expect((await plan("deploy.plan")).blocked).toBeUndefined();
    expect(await exec("deploy.apply")).toMatchObject({ ok: true });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });
  it("needs a new confirmation when the source changes", async () => {
    await confirmImports(h.db!, project());
    web().source = { ...source, ref: "d".repeat(40) };
    await refusedEverywhere("Review what Zenith is unsure about in web");
  });
  it("is refused once access to the repository is lost, also for a service that did not change", async () => {
    await connectRepository(h.db!, ctx.workspaceId);
    await confirmImports(h.db!, project());
    await loseRepository(h.db!, ctx.workspaceId);
    await refusedEverywhere("can no longer read acme/web");
    db().revisions[0].manifest = structuredClone(project().workingManifest);
    q.environment(ctx.environmentId!)!.deployedRevisionId = db().revisions[0].id;
    project().workingManifest.services.push({ ...web(), id: "side", name: "side", source: { type: "image", image: "example/side:1" } });
    await refusedEverywhere("can no longer read acme/web");
  });
  it("is refused when the draft builds from two repositories", async () => {
    project().workingManifest.services.push({ ...web(), id: "api", name: "api", source: { ...source, repo: "https://github.com/acme/api" } });
    await confirmImports(h.db!, project());
    await refusedEverywhere("A project uses one source repository");
  });
  it.each([
    ["can't be opened", () => { store.__zenithPlatformDb = Promise.reject(new Error("CANARY down")); store.__zenithPlatformDb.catch(() => undefined); }],
    ["can't be read", () => { store.__zenithPlatformDb = Promise.resolve({ query: async () => { throw new Error("CANARY unreadable"); } }); }],
  ])("is refused when the records %s", async (_what, breakStore) => {
    await confirmImports(h.db!, project());
    breakStore();
    await refusedEverywhere("could not be checked");
    expect((await exec("deploy.apply")).error).not.toContain("CANARY");
  });
  it("does not start after an approval when access was lost while it waited, and starts once it is back", async () => {
    await connectRepository(h.db!, ctx.workspaceId);
    await confirmImports(h.db!, project());
    h.setEngine(scriptedEngine("github-approval", () => requireApproval(1)));
    expect(await exec("deploy.apply")).toMatchObject({ ok: true, data: { status: "awaiting_approval" } });
    const approve = () => approveWorkflowDeployment({ ...ctx, actor: { type: "user", id: "admin-b", name: "Admin B" } }, db().deployments[0]);
    await loseRepository(h.db!, ctx.workspaceId);
    expect(await approve()).toMatchObject({ ok: false, error: expect.stringContaining("can no longer read acme/web") });
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    await loseRepository(h.db!, ctx.workspaceId, false);
    expect(await approve()).toMatchObject({ ok: true });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });
});

describe("what the import check leaves alone", () => {
  it("a project without a GitHub source, whose import records are not even opened", async () => {
    store.__zenithPlatformDb = Promise.resolve({ query: async () => { throw new Error("must not be asked"); } });
    web().source = { type: "image", image: "example/web:2" };
    expect((await plan("deploy.plan")).blocked).toBeUndefined();
    expect(await exec("deploy.apply")).toMatchObject({ ok: true });
  });
  it("a rollback to a revision built from a repository Zenith can no longer read", async () => {
    await connectRepository(h.db!, ctx.workspaceId); await loseRepository(h.db!, ctx.workspaceId);
    db().revisions.push({ ...structuredClone(db().revisions[0]), id: "bridge-r2", number: 2 });
    db().revisions[0].manifest.services[0].source = { ...source };
    q.environment(ctx.environmentId!)!.deployedRevisionId = "bridge-r2";
    expect(await exec("deploy.rollback", { toRevisionId: "bridge-r1" })).toMatchObject({ ok: true });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });
});
