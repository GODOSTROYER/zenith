/**
 * A reviewed Deploy click on the shared store, end to end in one process: the real
 * actions, the real migrations and a real broker over SQL (PGlite). The workflow
 * gateway and the start evidence are fakes, so "started" here never means Temporal.
 * Real PostgreSQL, PostgREST, Temporal and killed processes: reviewed-dispatch.live.test.ts.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext, ActionResult } from "@/lib/actions/core";
import type { DeployWorkflowInput } from "@/lib/workflows/types";
import { tempDataDir } from "../_support/data-dir";
import { productSqlClient } from "../_support/product-sql-client";
import { BETA_TARGET_ENV, customerConfig, CUSTOMER_ACCOUNT, proveConnection, seedVerifiedConnection } from "../_support/aws-target";
import { BackpressureError } from "@/lib/ops/errors";
import { confirmImports, connectRepository, loseRepository } from "../_support/github-import";

tempDataDir("zenith-reviewed-dispatch-");
vi.stubEnv("ZENITH_STORE", "postgres");
/** Manifests, for the blocking read. There is no server here; the event read only hints at a number the insert corrects. */
const stored: Record<string, unknown>[] = [];
vi.mock("@/lib/db/pg/sync-rest", async (original) => ({ ...(await original<typeof import("@/lib/db/pg/sync-rest")>()), restSync: (call: { table: string; path: string }) => ({ rows: call.table === "revision_manifests" ? stored.filter((row) => call.path.includes(String(row.revision_id))) : [] }) }));
const { runAction } = await import("@/lib/actions/core");
await import("@/lib/actions/defs");
const { loadSnapshot, resetPgClient } = await import("@/lib/db/postgres-store");
const { runWithSnapshot } = await import("@/lib/db/request-snapshot");
const { db, flushPendingAsync, q } = await import("@/lib/db/store");
const { bridgeDeps, setBridgeDepsForTests } = await import("@/lib/bridge/deps");
const { repos } = await import("@/lib/controlplane/db");
const { runReviewedDispatch, setReviewedDispatchDepsForTests } = await import("@/lib/bridge/reviewed-dispatch");
const { deliverPlanApproval } = await import("@/lib/bridge/lifecycle");
const { repairUnboundDeployments } = await import("@/lib/bridge/deploy");
const { deploymentReservation, readReviewedDeployments } = await import("@/lib/db/pg/reviewed-deployment");
const { reviewedDeploymentPass } = await import("@/lib/bridge/reviewed-pass");
const { changeLimits, listReservations, releaseReservation } = await import("@/lib/ops/reviewed-deployments");
const { reviewToken } = await import("@/lib/actions/defs/reviewed-deploy");
const { loadPolicyEngine } = await import("@/lib/policy");
const { createBroker, setPlatformBrokerForTests } = await import("@/lib/capabilities/platform");
const { productRoleResolver, productScopeResolver } = await import("@/lib/capabilities/product-adapters");
const { allowDecision, closeSharedPgliteAfterAll, makeHarness, requireApproval, scriptedEngine } = await import("../capabilities/support");
closeSharedPgliteAfterAll();

const sqlFile = (file: string) => readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8");
let pg: PGlite;
let h: Awaited<ReturnType<typeof makeHarness>>;
let ws: string;
/** The platform's id of the environment's AWS connection. */
let link: string;
let admission: { ok: true } | { ok: false; reason: string };
let evidence: "never_sent" | "unconfirmed" | "acknowledged";
const client = productSqlClient(async (text, params) => (await pg.query<Record<string, unknown>>(text, params)).rows);
const gateway = {
  startDeploy: vi.fn<(input: DeployWorkflowInput, reservation?: unknown) => Promise<unknown>>(),
  signalApproval: vi.fn(async () => ({ delivered: true as const })),
  cancelOperation: vi.fn(async () => ({ delivered: true as const })),
};
/** Where `platformDb()` keeps the process-wide store. */
type PlatformHolder = { __zenithPlatformDb?: Promise<unknown> };
const projectId = "portfolio", environmentId = "beta";
const actor = (id: string): ActionContext => ({ workspaceId: ws, projectId, environmentId, actor: { type: "user", id, name: id } });
/** One request: its own snapshot, then the write-back every mutating route awaits. */
const request = async <T>(id: string, body: () => Promise<T>): Promise<T> =>
  runWithSnapshot(await loadSnapshot(client, { id, email: "" }), async () => { const out = await body(); await flushPendingAsync(); return out; });
const act = (action: string, input: unknown = {}, id = "editor"): Promise<ActionResult> =>
  request(id, async () => (await runAction(action, actor(id), input, { mode: "execute" })).result!);
const tokenNow = () => request("editor", async () => reviewToken(q.project(projectId)!, q.environment(environmentId)!));
const click = async (token?: string) => act("deploy.apply", { reviewedToken: token ?? (await tokenNow()) });
const rows = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows;
const reservations = async () => (await readReviewedDeployments({ workspaceId: ws })).reservations;
const only = async () => { const all = await reservations(); expect(all).toHaveLength(1); return all[0]; };
const environment = async () => (await rows<{ active_deployment_id: string | null; deployed_revision_id: string | null }>("select active_deployment_id, deployed_revision_id from public.environments where id=$1", [environmentId]))[0];
const deployment = async (id: string) => (await rows<{ status: string; data: Record<string, unknown> }>("select status, data from public.deployments where id=$1", [id]))[0];
const operations = async () => (await h.store.listOperations(ws)).items;
const lapse = () => pg.exec("update public.reviewed_deployment_outbox set lease_until = clock_timestamp() - interval '1 second' where lease_until is not null; update public.reviewed_deployment_outbox set next_attempt_at = clock_timestamp()");
/** The product row of the worker's own final write, as the execution worker projects it. */
const workerFinishes = async (operationId: string, outcome: "succeeded" | "failed") => {
  await h.broker.completeExecution({ workspaceId: ws, operationId, outcome });
};
const aged = (operationId: string) => h.db!.query("update platform.operations set finished_at = clock_timestamp() - interval '5 minutes' where id = $1", [operationId]);
/** Run a pass that stops for ever at `point`, as a killed process does. Resolves once it got there. */
async function stopsAt(arm: (reached: () => Promise<never>) => void, body: () => Promise<unknown> = () => runReviewedDispatch()): Promise<void> {
  const arrived = Promise.withResolvers<void>();
  arm(() => { arrived.resolve(); return new Promise<never>(() => undefined); });
  void body();
  await arrived.promise;
}

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create role service_role nologin; create role anon nologin; create role authenticated nologin;");
  for (const file of ["0001_system_of_record.sql", "0027_product_flush_atomic.sql", "0032_reviewed_deployment_outbox.sql", "0034_reviewed_deployment_lifecycle.sql", "0035_environment_lifetime_and_inventory.sql"]) await pg.exec(sqlFile(file));
});
afterAll(async () => { resetPgClient(); await pg.close(); vi.unstubAllEnvs(); });

const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();
const inventory = (outcome: "complete" | "unreadable", age = "0 seconds") => rows(`insert into public.aws_inventory_readings (workspace_id, connection_id, outcome, observed_at, regions) values ($1,'linked-aws',$2,clock_timestamp() - $3::interval,'{us-east-1}')
  on conflict (workspace_id, connection_id) do update set outcome = excluded.outcome, observed_at = excluded.observed_at`, [ws, outcome, age]);
const expire = (at: string) => rows("update public.environments set data = jsonb_set(data, '{expiresAt}', to_jsonb($1::text))", [at]);
let count = 0;
beforeEach(async () => {
  vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
  vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://product.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubGlobal("fetch", async () => new Response("[]", { status: 200 })); // the audit log only
  resetPgClient(client);
  ws = `ws-${++count}-${Date.now()}`;
  evidence = "acknowledged";
  gateway.startDeploy.mockReset().mockResolvedValue({ started: true });
  gateway.cancelOperation.mockClear();
  h = await makeHarness({ kind: "pglite", engine: scriptedEngine("reviewed-v1", () => allowDecision()) });
  h.broker = createBroker({ ...h.deps, scopes: productScopeResolver(), roles: productRoleResolver() });
  setPlatformBrokerForTests(h.broker);
  setBridgeDepsForTests({
    workflows: gateway, readiness: async () => ({ provider: "aws", ready: true, checks: [], checkedAt: new Date().toISOString() }),
    rollbackAdmission: async () => admission,
    browserSession: async (c) => ({ method: "browser_session", subject: c.actor.id, verifiedAtMs: Date.now() }),
  });
  (globalThis as PlatformHolder).__zenithPlatformDb = Promise.resolve(h.db);
  for (const [name, value] of Object.entries(BETA_TARGET_ENV)) vi.stubEnv(name, value);
  admission = { ok: true };
  link = `link-${ws}`;
  await seedVerifiedConnection(h.db!, ws, link);
  setReviewedDispatchDepsForTests({ startEvidence: async () => ({ state: evidence }) });
  const manifest = { version: 1, services: [{ id: "web", name: "web", kind: "web", source: { type: "image", image: "example.local/web:1" }, size: "small", replicas: 1, port: 3000, ownership: "managed", env: [] }], resources: [], routes: [], bindings: [] };
  await pg.exec(`truncate public.workspaces, public.members, public.connections, public.projects, public.environments, public.revisions, public.revision_manifests,
    public.deployments, public.deployment_events, public.reviewed_deployment_outbox, public.workspace_versions cascade;
    update public.reviewed_deployment_limits set max_builds=1, max_running_environments=5, max_active_deployments=5;`);
  await rows("insert into public.workspaces (id, workspace_id, slug, name) values ($1,$1,'demo','Demo')", [ws]);
  for (const [id, role] of [["editor", "editor"], ["admin", "admin"], ["viewer", "viewer"]]) await rows("insert into public.members (id, workspace_id, email, role, data) values ($1,$2,$3,$4,$5)", [id, ws, `${id}@example.test`, role, JSON.stringify({ name: id })]);
  await rows("insert into public.connections (id, workspace_id, provider, status, data) values ('linked-aws',$1,'aws','healthy',$2)", [ws, JSON.stringify({ platformConnectionId: link, label: "AWS", region: "us-east-1", grantedPermissions: [] })]);
  await rows("insert into public.projects (id, workspace_id, slug, name, data) values ($1,$2,'portfolio','Portfolio',$3)", [projectId, ws, JSON.stringify({ workingManifest: manifest, origin: { type: "blank" } })]);
  await rows("insert into public.environments (id, workspace_id, project_id, class, connection_id, data) values ($1,$2,$3,'staging','linked-aws',$4)", [environmentId, ws, projectId,
    JSON.stringify({ name: "Beta", managementMode: "zenith_managed", policies: { approvalRequired: false, allowStatefulDeletion: false }, region: "us-east-1", baseDomain: "example.test", expiresAt: inHours(100) })]);
  await inventory("complete");
});
afterEach(() => { delete (globalThis as PlatformHolder).__zenithPlatformDb; setBridgeDepsForTests(null); setReviewedDispatchDepsForTests(null); setPlatformBrokerForTests(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const requireProductApproval = () => pg.exec(`update public.environments set data = jsonb_set(data, '{policies,approvalRequired}', 'true')`);

describe("beta guardrails at the start", () => {
  const held = async () => { vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); const result = await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on"); return result; };
  it("reserves nothing for an expired environment, and works again once it is extended", async () => {
    await expire(inHours(-1));
    expect(await click()).toMatchObject({ ok: false, error: expect.stringContaining("has expired") });
    expect(await reservations()).toHaveLength(0);
    await expire(inHours(24));
    expect(await click()).toMatchObject({ ok: true, data: { status: "dispatched" } });
  });
  it.each([["unreadable", "0 seconds"], ["complete", "2 hours"]] as const)("reserves nothing while the inventory is %s and %s old", async (outcome, age) => {
    await inventory(outcome, age);
    expect(await click()).toMatchObject({ ok: false, error: expect.stringContaining("could not confirm what is running") });
    expect(await reservations()).toHaveLength(0);
    expect(gateway.startDeploy).not.toHaveBeenCalled();
  });
  it("does not start a waiting reservation after the environment expires, and starts it once extended", async () => {
    expect(await held()).toMatchObject({ ok: true, data: { status: "held" } });
    await expire(inHours(-1)); await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "held" });
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    await expire(inHours(24)); await lapse(); await runReviewedDispatch();
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["environment_expired", () => expire(inHours(-1)), () => expire(inHours(24))],
    ["lifetime_missing", () => pg.exec("update public.environments set data = data - 'expiresAt'"), () => expire(inHours(24))],
    ["inventory_missing", () => pg.exec("delete from public.aws_inventory_readings"), () => inventory("complete")],
    ["inventory_unreadable", () => inventory("unreadable"), () => inventory("complete")],
    ["inventory_stale", () => inventory("complete", "2 hours"), () => inventory("complete")],
  ] as const)("%s: a waiting reservation says so, keeps its environment, and starts once that has passed", async (reason, block, clear) => {
    await held();
    await block(); await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ claimed: 1, waiting: 1 });
    const row = await only();
    expect(row).toMatchObject({ state: "held", waitReason: reason, startAuthorized: false });
    expect((await operations()).map((op) => op.status)).toEqual(["approved"]);
    expect((await environment()).active_deployment_id).toBe(row.deploymentId);
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    await clear(); await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "dispatched", waitReason: null });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });
  it("a deployment that waits for one of them can still be cancelled", async () => {
    await held(); await inventory("unreadable"); await lapse(); await runReviewedDispatch();
    expect(await act("deploy.cancel", { deploymentId: (await only()).deploymentId })).toMatchObject({ ok: true });
    expect((await operations()).map((op) => op.status)).toEqual(["cancelled"]);
    expect((await environment()).active_deployment_id).toBeNull();
  });
  it("a permission check that is only too old waits for the next one", async () => {
    const row = await held().then(only);
    await h.db!.query("update platform.aws_connection_checks set checked_at = clock_timestamp() - interval '2 hours', expires_at = clock_timestamp() - interval '1 hour' where kind = 'deploy_permissions'");
    await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "held", waitReason: "permissions_expired" });
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    await proveConnection(h.db!, ws, link, customerConfig()); await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "dispatched", deploymentId: row.deploymentId });
  });
  it("refuses a draft over the size limits, in the plan and in execute", async () => {
    await pg.exec(`update public.projects set data = jsonb_set(data, '{workingManifest,services,0,replicas}', '9')`);
    const plan = await request("editor", async () => (await runAction("deploy.plan", actor("editor"), {}, { mode: "plan" })).plan!);
    expect(plan.blocked).toContain("replicas");
    expect(await click()).toMatchObject({ ok: false, error: expect.stringContaining("replicas") });
    expect(await reservations()).toHaveLength(0);
  });
  it("checks the size limits of the saved revision again before it starts", async () => {
    await held();
    const replicas = async (n: number) => {
      await pg.exec(`update public.revision_manifests set manifest = jsonb_set(manifest, '{services,0,replicas}', '${n}')`);
      stored.splice(0, stored.length, ...await rows("select * from public.revision_manifests"));
      await lapse(); await runReviewedDispatch();
    };
    await replicas(9);
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    expect(await only()).toMatchObject({ state: "held", waitReason: "size_limits" });
    await replicas(1); // the same reservation, within the limits
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
    stored.length = 0;
  });
  it("still rolls back an expired environment with no current inventory", async () => {
    for (const next of [1, 2]) {
      await pg.exec(`update public.projects set data = jsonb_set(data, '{workingManifest,services,0,source,image}', '"example.local/web:${next}"')`);
      expect(await click()).toMatchObject({ ok: true });
      const row = (await reservations()).find((r) => r.state === "dispatched")!;
      await workerFinishes(row.operationId!, "succeeded"); await aged(row.operationId!); await lapse(); await runReviewedDispatch();
    }
    gateway.startDeploy.mockClear();
    await expire(inHours(-1)); await inventory("unreadable");
    stored.push(...await rows("select * from public.revision_manifests"));
    const first = (await rows<{ id: string }>("select id from public.revisions where number = 1"))[0].id;
    expect(await act("deploy.rollback", { toRevisionId: first })).toMatchObject({ ok: true });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
    stored.length = 0;
  });
});

describe("a reviewed GitHub import", () => {
  const source = { type: "git", repo: "https://github.com/acme/web", ref: "c".repeat(40), dockerfile: "Dockerfile" };
  const draft = () => request("editor", async () => structuredClone(q.project(projectId)!));
  const saveManifests = async () => stored.splice(0, stored.length, ...await rows("select * from public.revision_manifests"));
  beforeEach(async () => {
    await rows("update public.projects set data = jsonb_set(data, '{workingManifest,services,0,source}', $1::jsonb)", [JSON.stringify(source)]);
    await connectRepository(h.db!, ws);
  });
  afterEach(async () => { stored.length = 0; await h.db!.query("delete from platform.github_source_bindings where workspace_id = $1", [ws]); });
  const waiting = async () => {
    await confirmImports(h.db!, await draft());
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off");
    expect(await click()).toMatchObject({ ok: true, data: { status: "held" } });
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on"); await saveManifests();
  };

  it("reserves nothing before the open points are confirmed, in the plan and in execute", async () => {
    const plan = await request("editor", async () => (await runAction("deploy.plan", actor("editor"), {}, { mode: "plan" })).plan!);
    expect(plan.blocked).toContain("Review what Zenith is unsure about in web");
    expect(await click()).toMatchObject({ ok: false, error: expect.stringContaining("Review what Zenith is unsure about in web") });
    expect(await reservations()).toHaveLength(0);
    await confirmImports(h.db!, await draft());
    expect(await click()).toMatchObject({ ok: true, data: { status: "dispatched" } });
  });
  it.each([
    ["repository access", () => loseRepository(h.db!, ws), () => loseRepository(h.db!, ws, false)],
    ["the confirmation", () => h.db!.query("delete from platform.github_import_acknowledgements where workspace_id = $1", [ws]), async () => confirmImports(h.db!, await draft())],
  ])("keeps a waiting reservation on hold while %s is withdrawn, and starts it once it is back", async (_what, withdraw, restore) => {
    await waiting();
    await withdraw(); await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "held", waitReason: "import_review", startAuthorized: false });
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    await restore(); await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "dispatched" });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });
  it("decides about the saved revision, not about a draft edited since", async () => {
    await waiting();
    await pg.exec(`update public.projects set data = jsonb_set(data, '{workingManifest,services,0,source,ref}', '"${"d".repeat(40)}"')`);
    await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "dispatched" });
  });
});

describe("a reservation while the operator's pause can't be read", () => {
  it("stays held, and starts once the pause is readable and off", async () => {
    const { buildRuntime, setOpsRuntimeForTests } = await import("@/lib/ops/runtime");
    const { opsLimitsFromEnv } = await import("@/lib/ops/config");
    let readable = false;
    const sql = new Proxy(h.db!, { get: (target, key) => key !== "query" ? Reflect.get(target, key) : async (text: string, params?: unknown[]) => {
      if (!readable && text.includes("platform.ops_maintenance")) throw new Error("unreadable");
      return target.query(text, params);
    } });
    vi.stubEnv("ZENITH_PLATFORM_DB", "pglite");
    setOpsRuntimeForTests(buildRuntime(opsLimitsFromEnv({}), async () => sql));
    try {
      expect(await click()).toMatchObject({ ok: true, data: { status: "held" } });
      await lapse(); await runReviewedDispatch();
      expect(await only()).toMatchObject({ state: "held", waitReason: "start_deferred", startAuthorized: false });
      expect(gateway.startDeploy).not.toHaveBeenCalled();
      readable = true; await lapse(); await runReviewedDispatch();
      expect(await only()).toMatchObject({ state: "dispatched" });
      expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
    } finally { setOpsRuntimeForTests(undefined); vi.stubEnv("ZENITH_PLATFORM_DB", undefined); }
  });
});

describe("one reviewed click", () => {
  it("reserves, starts once with its reservation, and frees the environment when the operation ends", async () => {
    const token = await tokenNow();
    const result = await click(token);
    expect(result).toMatchObject({ ok: true, summary: "Deploying revision 1 to Beta.", data: { status: "dispatched", revisionNumber: 1 } });
    const row = await only();
    expect(row).toMatchObject({ state: "dispatched", requestedBy: "editor", operationId: expect.any(String) });
    expect(gateway.startDeploy).toHaveBeenCalledExactlyOnceWith(
      { operationId: row.operationId, workspaceId: ws, projectId, environmentId, revisionId: row.revisionId, deploymentId: row.deploymentId, connectionId: "linked-aws", preApproved: true, build: false },
      { workspaceId: ws, projectId, environmentId, deploymentId: row.deploymentId, revisionId: row.revisionId });
    const record = await deployment(row.deploymentId);
    expect(record.data).toMatchObject({ operationId: row.operationId, workflowStartedAt: expect.any(String), changeSummary: "2 added" });
    expect(record.data).not.toHaveProperty("guidedReviewHeld");

    // The same click again, from a page that never got the answer.
    expect(await click(token)).toMatchObject({ ok: true, data: { deploymentId: row.deploymentId, resumed: true } });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
    expect(await operations()).toHaveLength(1);

    await workerFinishes(row.operationId!, "succeeded");
    await lapse(); await runReviewedDispatch();
    expect((await only()).state).toBe("dispatched"); // the worker still has time to write its own record
    await aged(row.operationId!); await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ settled: 1 });
    expect(await only()).toMatchObject({ state: "settled", outcome: "succeeded", reason: "operation_succeeded" });
    expect(await environment()).toEqual({ active_deployment_id: null, deployed_revision_id: row.revisionId });
    expect((await deployment(row.deploymentId)).status).toBe("succeeded");
    expect(await tokenNow()).not.toBe(token);
  });

  it("two people racing one draft get one reservation and one start", async () => {
    const token = await tokenNow();
    const results = await Promise.all([click(token), click(token), act("deploy.apply", { reviewedToken: token }, "admin")]);
    expect(results.filter((r) => r.ok).length).toBeGreaterThanOrEqual(1);
    await lapse(); await runReviewedDispatch();
    expect((await only()).state).toBe("dispatched");
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("keeps a reservation on hold while cloud dispatch is off, says so, and lets it be cancelled", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off");
    const plan = await request("editor", async () => (await runAction("deploy.plan", actor("editor"), {}, { mode: "plan" })).plan!);
    expect(plan.blocked).toBeUndefined();
    expect(plan.warnings.join(" ")).toMatch(/on hold.*nothing starts/i);
    const held = await click(plan.reviewedDeployment!.token);
    expect(held).toMatchObject({ ok: true, data: { status: "held" } });
    expect(held.summary).toMatch(/on hold. Nothing has started/);
    const row = await only();
    expect(await runReviewedDispatch()).toMatchObject({ claimed: 0 });
    expect(await operations()).toHaveLength(0);
    expect((await deployment(row.deploymentId)).data.guidedReviewHeld).toBe(true);

    expect((await act("deploy.cancel", { deploymentId: row.deploymentId }, "viewer")).ok).toBe(false);
    expect(await act("deploy.cancel", { deploymentId: row.deploymentId })).toMatchObject({ ok: true, data: { status: "cancelled" } });
    expect(await environment()).toEqual({ active_deployment_id: null, deployed_revision_id: null });
    expect((await deployment(row.deploymentId)).status).toBe("cancelled");

    // The same draft can be reviewed and deployed again, as a new deployment.
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    expect(await click()).toMatchObject({ ok: true, data: { status: "dispatched", revisionNumber: 2 } });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("starts a held reservation once dispatch is turned on, without another click", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off");
    await click();
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    expect(await runReviewedDispatch()).toMatchObject({ claimed: 1, dispatched: 1 });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("refuses an exhausted quota or a stale review without writing anything", async () => {
    await pg.exec("update public.reviewed_deployment_limits set max_running_environments=0");
    const before = await rows("select (select count(*)::int from public.revisions) r, (select count(*)::int from public.deployments) d, (select version::int from public.environments) v");
    expect(await click()).toMatchObject({ ok: false, error: expect.stringMatching(/up to 0 environment/) });
    await pg.exec("update public.reviewed_deployment_limits set max_running_environments=5");
    const token = await tokenNow();
    await pg.exec(`update public.projects set version=version+1, data=jsonb_set(data,'{workingManifest,services,0,port}','8080')`);
    expect(await click(token)).toMatchObject({ ok: false, error: expect.stringMatching(/changed after review/) });
    expect(await rows("select (select count(*)::int from public.revisions) r, (select count(*)::int from public.deployments) d, (select version::int from public.environments) v")).toEqual(before);
    expect(await reservations()).toHaveLength(0);
  });
});

describe("approval", () => {
  it("waits for the environment's approval, then starts from the approval click", async () => {
    await requireProductApproval();
    const parked = await click();
    expect(parked).toMatchObject({ ok: true, data: { status: "awaiting_approval" } });
    const row = await only();
    expect(await deployment(row.deploymentId)).toMatchObject({ status: "awaiting_approval" });
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    expect((await act("deploy.approve", { deploymentId: row.deploymentId })).ok).toBe(false); // an editor is not an admin
    expect(await act("deploy.approve", { deploymentId: row.deploymentId }, "admin")).toMatchObject({ ok: true, data: { status: "dispatched" } });
    expect(await only()).toMatchObject({ state: "dispatched", approvedBy: "admin" });
    expect((await deployment(row.deploymentId)).status).toBe("planning");
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("under the default policy, starts from the approval click and records both approvals", async () => {
    h.setEngine(() => loadPolicyEngine());
    expect(await click()).toMatchObject({ ok: true, data: { status: "awaiting_approval" } });
    const row = await only();
    expect(await act("deploy.approve", { deploymentId: row.deploymentId }, "admin")).toMatchObject({ ok: true, data: { status: "dispatched" } });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("starts a deployment that was approved on the platform page", async () => {
    h.setEngine(scriptedEngine("reviewed-v1", () => requireApproval(1, "admin")));
    await click();
    const row = await only();
    const op = (await h.store.getOperation(ws, row.operationId!))!;
    const approver = { kind: "user" as const, id: "admin", name: "admin" };
    const delivered = await request("admin", async () => {
      const outcome = await h.broker.approve({ workspaceId: ws, operationId: op.id, proposalDigest: op.proposalDigest, approver, session: { method: "browser_session", subject: "admin", verifiedAtMs: Date.now() } });
      return deliverPlanApproval(outcome.operation, approver);
    });
    expect(delivered).toEqual({ delivered: true });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("releases the environment when an approver rejects the operation", async () => {
    h.setEngine(scriptedEngine("reviewed-v1", () => requireApproval(1, "admin")));
    await click();
    const row = await only();
    const op = (await h.store.getOperation(ws, row.operationId!))!;
    await request("admin", () => h.broker.reject({ workspaceId: ws, operationId: op.id, proposalDigest: op.proposalDigest, approver: { kind: "user", id: "admin", name: "admin" }, session: { method: "browser_session", subject: "admin", verifiedAtMs: Date.now() } }));
    await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "released", reason: "operation_rejected" });
    expect((await environment()).active_deployment_id).toBeNull();
  });
});

describe("a process that stops", () => {
  it("before the claim: the next pass starts the reservation", async () => {
    const { holdReviewedAwsDeployment } = await import("@/lib/db/pg/reviewed-deployment");
    const token = await tokenNow();
    const reviewed = await bridgeDeps().releaseTarget.review({ workspaceId: ws, projectId, environmentId, connectionId: link, region: "us-east-1" });
    await request("editor", () => holdReviewedAwsDeployment(actor("editor"), token, 0, reviewed.ok ? { reviewedTarget: reviewed.reviewed } : {}));
    expect(await runReviewedDispatch()).toMatchObject({ dispatched: 1 });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("after the proposal and before it was recorded: the same operation is found, not a second one", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    const propose = h.broker.propose.bind(h.broker);
    await stopsAt((reached) => { vi.spyOn(h.broker, "propose").mockImplementationOnce(async (...args) => { await propose(...args); return reached(); }); });
    expect((await only()).operationId).toBeNull();
    expect(await runReviewedDispatch()).toMatchObject({ claimed: 0 }); // the lease still stands
    await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ dispatched: 1 });
    expect(await operations()).toHaveLength(1);
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("after authorizing and before claiming the operation: the start happens once, later", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    await stopsAt((reached) => { vi.spyOn(h.broker, "beginExecution").mockImplementationOnce(() => reached()); });
    expect(await only()).toMatchObject({ state: "claimed", startAuthorized: true });
    await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ dispatched: 1 });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("after the start was accepted: the reservation follows the retained start and sends nothing", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    await stopsAt((reached) => { gateway.startDeploy.mockImplementationOnce(() => reached()); });
    await lapse(); evidence = "unconfirmed";
    expect(await runReviewedDispatch()).toMatchObject({ uncertain: 1 });
    const row = await only();
    expect((await environment()).active_deployment_id).toBe(row.deploymentId);
    await lapse(); evidence = "acknowledged"; // the relay read the original start back
    expect(await runReviewedDispatch()).toMatchObject({ dispatched: 1 });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
    expect((await deployment(row.deploymentId)).data).toMatchObject({ workflowStartedAt: expect.any(String) });
  });

  it("before settling: the ledger's outcome is recorded by the next pass", async () => {
    await click();
    const row = await only();
    await workerFinishes(row.operationId!, "failed"); await aged(row.operationId!); await lapse();
    const getOperation = h.store.getOperation.bind(h.store);
    await stopsAt((reached) => { vi.spyOn(h.store, "getOperation").mockImplementationOnce(() => reached()).mockImplementation(getOperation); });
    await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ settled: 1 });
    expect(await only()).toMatchObject({ state: "settled", outcome: "failed" });
    expect(await environment()).toEqual({ active_deployment_id: null, deployed_revision_id: null });
  });
});

describe("a start nobody can confirm", () => {
  const loseTheAnswer = async () => {
    gateway.startDeploy.mockRejectedValueOnce(new Error("CANARY connection reset"));
    evidence = "unconfirmed";
    const result = await click();
    expect(result).toMatchObject({ ok: false, data: { status: "uncertain" } });
    expect(JSON.stringify(result)).not.toContain("CANARY");
    return only();
  };

  it("is read back, never sent again, and holds the environment", async () => {
    const row = await loseTheAnswer();
    for (let i = 0; i < 3; i++) { await lapse(); await runReviewedDispatch(); }
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
    expect((await environment()).active_deployment_id).toBe(row.deploymentId);
    expect(await click()).toMatchObject({ ok: false, error: expect.stringMatching(/Another deployment is active/) });
    expect((await only()).state).toBe("uncertain");
  });

  it("stays claimed in the ledger, so the durable relay may still read the original start back", async () => {
    const row = await loseTheAnswer();
    // `uncertain` is final there: marking it now would refuse the workflow that may already be running.
    expect((await h.store.getOperation(ws, row.operationId!))!.status).toBe("running");
    await lapse(); evidence = "acknowledged";
    expect(await runReviewedDispatch()).toMatchObject({ dispatched: 1 });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("is closed by itself only when no attempt was ever recorded and none can follow", async () => {
    const row = await loseTheAnswer();
    evidence = "never_sent";
    await lapse(); await runReviewedDispatch();
    expect((await only()).state).toBe("uncertain"); // the claim still stands, so the relay may still send the first attempt
    await h.broker.markUncertain({ workspaceId: ws, operationId: row.operationId!, reason: "The claim lapsed." });
    await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ settled: 1 });
    expect(await only()).toMatchObject({ outcome: "failed", reason: "start_never_sent" });
    expect((await environment()).active_deployment_id).toBeNull();
  });
});

describe("the operator", () => {
  const release = (row: { deploymentId: string }, workflow: "running" | "closed" | "absent" | "unreachable", note = "checked the account") =>
    releaseReservation({ workspaceId: ws, deploymentId: row.deploymentId, note }, "operator-1", async () => workflow);

  it("can close an uncertain start only once nothing can act on it any more", async () => {
    gateway.startDeploy.mockRejectedValueOnce(new Error("connection reset"));
    evidence = "unconfirmed";
    await click();
    const row = await only();
    await expect(release(row, "absent")).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/still running/) });
    await h.broker.markUncertain({ workspaceId: ws, operationId: row.operationId!, reason: "The claim lapsed." });
    await expect(release(row, "unreachable")).rejects.toMatchObject({ status: 503 });
    await expect(release(row, "running")).rejects.toMatchObject({ status: 409 });
    expect((await environment()).active_deployment_id).toBe(row.deploymentId);

    expect(await release(row, "closed")).toMatchObject({ state: "released", endedBy: "operator-1", reason: "operator_released: checked the account" });
    expect((await environment()).active_deployment_id).toBeNull();
    expect((await deployment(row.deploymentId)).data.error).toMatch(/Check the cloud account for anything it created/);
    await expect(release(row, "closed")).rejects.toMatchObject({ status: 409 });
    // Its reservation is over, so a late relay pass has nothing to send with.
    expect(await deploymentReservation({ workspaceId: ws, deploymentId: row.deploymentId, operationId: row.operationId! })).toBeUndefined();
  });

  it("gets no answer about a workflow whose retained start cannot be read", async () => {
    (globalThis as PlatformHolder).__zenithPlatformDb = Promise.resolve({ query: async () => { throw new Error("ledger unavailable"); } });
    const { readWorkflow } = await import("@/lib/ops/reviewed-deployments");
    expect(await readWorkflow("op-1", ws)).toBe("unreachable");
  });

  it("cannot release a deployment that is simply running", async () => {
    await click();
    const row = await only();
    await expect(release(row, "closed")).rejects.toMatchObject({ status: 409 });
    await h.broker.markUncertain({ workspaceId: ws, operationId: row.operationId!, reason: "The worker stopped." });
    await expect(release(row, "closed")).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/not uncertain/) });
    await lapse(); await runReviewedDispatch();
    expect(await release(row, "closed")).toMatchObject({ state: "released" });
  });

  it("reads and changes the limits by version", async () => {
    const { limits } = await listReservations({ open: true });
    expect(limits).toMatchObject({ max_workspaces: 3, max_running_environments: 5, max_builds: 1, max_builds_per_workspace: 1 });
    expect(await changeLimits({ max_builds: 2, expectedVersion: limits.version }, "operator-1")).toMatchObject({ max_builds: 2, updated_by: "operator-1", version: limits.version + 1 });
    await expect(changeLimits({ max_builds: 3, expectedVersion: limits.version }, "operator-1")).rejects.toMatchObject({ status: 409 });
  });
});

describe("what a reservation does not survive", () => {
  it("the requester losing access, or the target changing, before the start", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    await pg.exec("update public.members set role='viewer' where id='editor'");
    await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "released", reason: "authority_revoked" });
    await pg.exec("update public.members set role='editor' where id='editor'");

    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    await pg.exec("update public.connections set data = jsonb_set(data, '{platformConnectionId}', '\"another-account\"')");
    await runReviewedDispatch();
    expect((await reservations())[0]).toMatchObject({ state: "released", reason: "target_changed" });
    expect((await operations()).map((op) => op.status)).toEqual(["cancelled"]);
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    expect((await environment()).active_deployment_id).toBeNull();
  });

  it("a cancellation that lands while a consumer is about to start", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    const row = await only();
    const propose = h.broker.propose.bind(h.broker);
    vi.spyOn(h.broker, "propose").mockImplementationOnce(async (...args) => {
      const proposed = await propose(...args);
      expect(await act("deploy.cancel", { deploymentId: row.deploymentId })).toMatchObject({ ok: true });
      return proposed;
    });
    await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "cancelled", reason: "cancelled_by_member" });
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    // The operation nobody will start is closed too, so nobody is asked to approve it.
    expect((await operations()).map((op) => op.status)).toEqual(["cancelled"]);
  });

  const waiting = async () => { vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on"); return only(); };
  const refusedAsChanged = async () => {
    await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "released", reason: "target_changed" });
    expect((await operations()).map((op) => op.status)).toEqual(["cancelled"]);
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    expect((await environment()).active_deployment_id).toBeNull();
  };

  it("the plan names the exact AWS target, and the reservation keeps it", async () => {
    const token = await tokenNow();
    const plan = (await request("editor", async () => (await runAction("deploy.apply", actor("editor"), { reviewedToken: token }, { mode: "plan" })).plan))!;
    expect(plan.blocked).toBeUndefined();
    expect(plan.details).toContain(`Deploys to AWS account ${CUSTOMER_ACCOUNT} in us-east-1.`);
    expect((await waiting()).reviewedTarget).toEqual({ kind: "customer-owned", workspaceId: ws, projectId, environmentId, accountId: CUSTOMER_ACCOUNT, region: "us-east-1", connectionId: link, bindingVersion: 1 });
  });

  it.each([
    ["region", `data = jsonb_set(data, '{region}', '"eu-west-1"')`], ["name", `data = jsonb_set(data, '{name}', '"Other"')`],
    ["stateful deletion policy", `data = jsonb_set(data, '{policies,allowStatefulDeletion}', 'true')`], ["class", "class = 'production'"],
  ])("another %s than the reviewed one", async (_what, change) => {
    await waiting();
    await pg.exec(`update public.environments set ${change}, version = version + 1`);
    await refusedAsChanged();
  });

  it("another manifest than the reviewed one", async () => {
    await waiting();
    await pg.exec(`update public.revision_manifests set manifest = jsonb_set(manifest, '{services,0,port}', '9999')`);
    await refusedAsChanged();
  });

  it("an AWS connection that was switched to another role since, even with every check passed again", async () => {
    const row = await waiting();
    const next = customerConfig(CUSTOMER_ACCOUNT, "ZenithDeployRole-v2");
    const staged = (await repos.connectionRotations.stage(h.db!, { workspaceId: ws, connectionId: link, candidateConfig: next, createdBy: "admin" }))!;
    await repos.connectionRotations.recordCandidateVerification(h.db!, { workspaceId: ws, id: staged.id, ok: true, detail: "ok" });
    expect((await repos.connectionRotations.promote(h.db!, { workspaceId: ws, id: staged.id, actorId: "admin" })).ok).toBe(true);
    await proveConnection(h.db!, ws, link, next);
    await refusedAsChanged();
    expect((await deployment(row.deploymentId)).data.error).toMatch(/changed after review.*Nothing was started/);
  });

  it("an AWS connection whose permission check failed since", async () => {
    await waiting();
    const { recordAwsCheck } = await import("@/lib/connections/aws-checks");
    await recordAwsCheck(h.db!, { workspaceId: ws, connectionId: link, config: customerConfig(), kind: "trust", outcome: "failed", checkVersion: 1 });
    await refusedAsChanged();
  });

  it("the worker compares the same target once more, by operation", async () => {
    const { checkReviewedTarget } = await import("@/lib/bridge/worker-target");
    await click();
    const row = await only();
    const input = { workspaceId: ws, projectId, environmentId, connectionId: link, region: "us-east-1", operationId: row.operationId!, deploymentId: row.deploymentId };
    expect(await checkReviewedTarget(h.db!, input)).toEqual({ ok: true });
    expect(await checkReviewedTarget(h.db!, { ...input, operationId: "op-other" })).toMatchObject({ ok: false });
    expect(await checkReviewedTarget(h.db!, { ...input, deploymentId: undefined })).toMatchObject({ ok: false });
    for (const other of [{ workspaceId: "other-ws" }, { projectId: "other" }, { environmentId: "other" }, { region: "eu-west-1" }, { connectionId: "other" }])
      expect(await checkReviewedTarget(h.db!, { ...input, ...other }), JSON.stringify(other)).toMatchObject({ ok: false, message: expect.any(String) });
    await repos.connections.revokeAudited(h.db!, { workspaceId: ws, id: link, actorId: "admin" });
    expect(await checkReviewedTarget(h.db!, input)).toMatchObject({ ok: false });
    vi.stubEnv("ZENITH_BETA_PROFILE", "off"); // only the beta reserves its deployments
    expect(await checkReviewedTarget(h.db!, { ...input, deploymentId: undefined })).toEqual({ ok: true });
  });

  it("the worker changes nothing for a reservation that ended, was never authorized, or kept no target", async () => {
    const { checkReviewedTarget } = await import("@/lib/bridge/worker-target");
    await click();
    const row = await only();
    const check = () => checkReviewedTarget(h.db!, { workspaceId: ws, projectId, environmentId, connectionId: link, region: "us-east-1", operationId: row.operationId!, deploymentId: row.deploymentId });
    expect(await check()).toEqual({ ok: true });
    await pg.exec("update public.reviewed_deployment_outbox set state = 'held', start_authorized_at = null");
    expect(await check()).toMatchObject({ ok: false });
    await pg.exec("update public.reviewed_deployment_outbox set state = 'dispatched', start_authorized_at = clock_timestamp(), reviewed_target = null");
    expect(await check()).toMatchObject({ ok: false });
    await rows("update public.reviewed_deployment_outbox set reviewed_target = $1", [JSON.stringify(row.reviewedTarget)]);
    expect(await check()).toEqual({ ok: true });
    await pg.exec("update public.reviewed_deployment_outbox set state = 'released', reason = 'operator_released: x', ended_at = clock_timestamp()");
    expect(await check()).toMatchObject({ ok: false, message: expect.stringMatching(/reservation.*ended/) });
  });

  /** Approved by an admin while the operator's pause puts the start off: the approval is recorded, and nothing is started. */
  const approvedAndDeferred = async () => {
    vi.spyOn(h.broker, "beginExecution").mockImplementationOnce(async () => { throw new BackpressureError("maintenance_dispatch_paused", "maintenance", "Dispatch is paused.", 5); });
    await click();
    const row = await only();
    expect(await act("deploy.approve", { deploymentId: row.deploymentId }, "admin")).toMatchObject({ ok: true, summary: expect.stringMatching(/Approval recorded/) });
    expect(await only()).toMatchObject({ state: "held", approvedBy: "admin", waitReason: "start_deferred" });
    return row;
  };
  const secondAdmin = () => rows("insert into public.members (id, workspace_id, email, role, data) values ('second',$1,'second@example.test','admin','{\"name\":\"second\"}')", [ws]);
  const role = (id: string, next: string) => rows("update public.members set role = $2 where id = $1", [id, next]);

  it("an approval is not taken while cloud dispatch is off", async () => {
    await requireProductApproval();
    const row = await waiting();
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off");
    expect(await act("deploy.approve", { deploymentId: row.deploymentId }, "admin")).toMatchObject({ ok: false, summary: "Approval cannot start a deployment." });
    expect((await only()).approvedBy).toBeNull();
  });

  it("the approver losing access before the start: somebody else has to approve", async () => {
    await requireProductApproval();
    const row = await approvedAndDeferred();
    await role("admin", "viewer");
    await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "held", approvedBy: null, requiresApproval: true, waitReason: "awaiting_approval" });
    expect((await deployment(row.deploymentId)).status).toBe("awaiting_approval");
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    await secondAdmin();
    expect(await act("deploy.approve", { deploymentId: row.deploymentId }, "second")).toMatchObject({ ok: true });
    expect(await only()).toMatchObject({ state: "dispatched", approvedBy: "second" });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("the approver losing access before the start: the approval of the platform operation does not stand in for it", async () => {
    // The operation needs an editor, so its own approval still counts after the admin became one. The reservation's does not.
    h.setEngine(scriptedEngine("reviewed-v1", () => requireApproval(1, "editor")));
    const row = await approvedAndDeferred();
    expect((await operations()).map((op) => op.status)).toEqual(["approved"]);
    await role("admin", "editor");
    for (let i = 0; i < 3; i++) { await lapse(); await runReviewedDispatch(); }
    expect(await only()).toMatchObject({ state: "held", approvedBy: null, requiresApproval: true, waitReason: "awaiting_approval", startAuthorized: false });
    expect((await operations()).map((op) => op.status)).toEqual(["approved"]);
    // Nor does the platform page's decision, delivered again by that same person.
    const op = (await h.store.getOperation(ws, row.operationId!))!;
    expect(await request("admin", () => deliverPlanApproval(op as never, { kind: "user", id: "admin", name: "admin" }))).toEqual({ delivered: false, reason: "unavailable" });
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    await secondAdmin();
    expect(await act("deploy.approve", { deploymentId: row.deploymentId }, "second")).toMatchObject({ ok: true, data: { status: "dispatched" } });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("another admin approving before anyone noticed that the first one lost access: that approval counts", async () => {
    await requireProductApproval();
    const row = await approvedAndDeferred();
    await role("admin", "viewer"); await secondAdmin();
    const { controlReviewedDeployment } = await import("@/lib/db/pg/reviewed-deployment");
    expect(await controlReviewedDeployment({ workspaceId: ws, deploymentId: row.deploymentId, actorId: "second" }, { command: "approve" })).toMatchObject({ outcome: "approved" });
    expect((await only()).approvedBy).toBe("second");
    await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "dispatched", approvedBy: "second" });
  });

  it("an operation whose own approval no longer counts: the environment is given back, not held until it expires", async () => {
    h.setEngine(scriptedEngine("reviewed-v1", () => requireApproval(1, "editor")));
    const row = await approvedAndDeferred();
    await role("admin", "viewer"); await secondAdmin();
    await lapse(); await runReviewedDispatch();
    expect(await only()).toMatchObject({ state: "held", waitReason: "awaiting_approval" });
    await act("deploy.approve", { deploymentId: row.deploymentId }, "second");
    expect(await only()).toMatchObject({ state: "released", reason: "approval_lapsed" });
    expect((await deployment(row.deploymentId)).data.error).toMatch(/approval.*no longer counts.*Nothing was started/i);
    expect((await operations()).map((op) => op.status)).toEqual(["cancelled"]);
    expect((await environment()).active_deployment_id).toBeNull();
    expect(gateway.startDeploy).not.toHaveBeenCalled();
  });

  it("the environment keeps its region and name while a reservation is open", async () => {
    await waiting();
    for (const change of [{ region: "eu-west-1" }, { name: "renamed" }])
      expect(await act("env.update", { environmentId, ...change }, "admin")).toMatchObject({ ok: false, error: expect.stringMatching(/deployment is planning on Beta right now/) });
  });

  /** A consumer stops between the authorization and the claim; its lease lapses and a second one puts the start off. */
  async function outlivedConsumer() {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    const begin = h.broker.beginExecution.bind(h.broker), go = Promise.withResolvers<void>(), there = Promise.withResolvers<void>();
    vi.spyOn(h.broker, "beginExecution").mockImplementationOnce(async (...args) => { there.resolve(); await go.promise; return begin(...args); })
      .mockImplementationOnce(async () => { throw new BackpressureError("maintenance_dispatch_paused", "maintenance", "Dispatch is paused.", 5); });
    const late = runReviewedDispatch();
    await there.promise;
    expect(await only()).toMatchObject({ state: "claimed", startAuthorized: true });
    await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ waiting: 1 });
    expect(await only()).toMatchObject({ state: "held", startAuthorized: false });
    return async () => { go.resolve(); return late; };
  }

  it("a consumer that outlived its lease: it cannot start what was cancelled since", async () => {
    const resume = await outlivedConsumer();
    const row = await only();
    // Only the reservation is cancelled; the process stops before it reaches the ledger.
    await rows("select public.zenith_control_reviewed_deployment($1::jsonb)", [JSON.stringify({ command: "cancel", workspaceId: ws, deploymentId: row.deploymentId, actorId: "editor" })]);
    await resume();
    expect(gateway.startDeploy).not.toHaveBeenCalled();
    expect(await only()).toMatchObject({ state: "cancelled" });
    expect((await operations()).map((op) => op.status)).toEqual(["cancelled"]);
    expect((await environment()).active_deployment_id).toBeNull();
  });

  it("a consumer that outlived its lease: an open reservation starts once, under a new claim", async () => {
    const resume = await outlivedConsumer();
    expect(await resume()).toMatchObject({ claimed: 2, dispatched: 1 });
    expect(await only()).toMatchObject({ state: "dispatched", startAuthorized: true });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("follows an operation that was found started without its authorization, and frees the environment", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    vi.spyOn(h.broker, "beginExecution").mockImplementationOnce(async () => { throw new BackpressureError("maintenance_dispatch_paused", "maintenance", "Dispatch is paused.", 5); });
    await runReviewedDispatch();
    const { operationId } = await only();
    await request("editor", () => h.broker.beginExecution({ workspaceId: ws, operationId: operationId!, holder: "other", audience: "worker" }));
    await workerFinishes(operationId!, "failed"); await aged(operationId!); await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ settled: 1 });
    expect(await only()).toMatchObject({ state: "settled", outcome: "failed" });
    expect((await environment()).active_deployment_id).toBeNull();
  });

  it("a cancellation ends the operation before it frees the environment, and only for someone who may cancel", async () => {
    h.setEngine(scriptedEngine("reviewed-v1", () => requireApproval(1, "admin")));
    await click();
    const row = await only();
    const { cancelReservation } = await import("@/lib/bridge/reviewed-dispatch");
    const target = { workspaceId: ws, deploymentId: row.deploymentId };
    expect(await cancelReservation({ ...target, actorId: "viewer" })).toBe("denied");
    expect((await operations()).map((op) => op.status)).toEqual(["awaiting_approval"]);
    const cancel = vi.spyOn(h.broker.deps.store, "cancelOperation").mockImplementationOnce(async () => {
      expect(await environment()).toMatchObject({ active_deployment_id: row.deploymentId });
      throw new Error("the ledger is away");
    });
    await expect(cancelReservation({ ...target, actorId: "editor" })).rejects.toThrow(/ledger/);
    expect(await only()).toMatchObject({ state: "held" });
    cancel.mockRestore();
    expect(await cancelReservation({ ...target, actorId: "editor" })).toBe("cancelled");
    expect((await operations()).map((op) => op.status)).toEqual(["cancelled"]);
    expect((await environment()).active_deployment_id).toBeNull();
  });

  it("an ended reservation's operation is only recorded as closed once it is, and one failure does not stop the others", async () => {
    const ended: string[] = [];
    for (let i = 0; i < 2; i++) {
      const propose = h.broker.propose.bind(h.broker);
      vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
      const { deploymentId } = (await reservations()).find((r) => !r.endedAt)!;
      ended.push(deploymentId);
      const spy = vi.spyOn(h.broker, "propose").mockImplementationOnce(async (...args) => {
        const proposed = await propose(...args);
        expect(await act("deploy.cancel", { deploymentId })).toMatchObject({ ok: true });
        return proposed;
      });
      await runReviewedDispatch({ deploymentId }); // one deployment only, so the operations stay behind
      spy.mockRestore();
    }
    const left = async () => (await readReviewedDeployments({ unclosed: true })).reservations.map((r) => r.deploymentId);
    expect((await left()).sort()).toEqual([...ended].sort());
    vi.spyOn(h.broker.deps.store, "cancelOperation").mockRejectedValueOnce(new Error("the ledger is away"));
    expect(await runReviewedDispatch()).toMatchObject({ closed: 1 });
    expect(await left()).toHaveLength(1);
    vi.spyOn(h.broker.deps.store, "cancelOperation").mockResolvedValueOnce(null as never); // not ended, and nobody can say why
    expect(await runReviewedDispatch()).toMatchObject({ closed: 0 });
    expect(await left()).toHaveLength(1);
    expect(await runReviewedDispatch()).toMatchObject({ closed: 1 });
    expect((await operations()).map((op) => op.status)).toEqual(["cancelled", "cancelled"]);
    expect(await left()).toEqual([]);
  });

  it("another workspace: it can neither read, cancel nor approve the reservation", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    const row = await only();
    await rows("insert into public.workspaces (id, workspace_id, slug, name) values ('other-ws','other-ws','other','Other')");
    await rows("insert into public.members (id, workspace_id, email, role) values ('stranger','other-ws','s@example.test','admin')");
    const foreign: ActionContext = { workspaceId: "other-ws", actor: { type: "user", id: "stranger", name: "stranger" } };
    for (const action of ["deploy.cancel", "deploy.approve"]) {
      const result = await request("stranger", async () => (await runAction(action, foreign, { deploymentId: row.deploymentId }, { mode: "execute" })).result!);
      expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/does not exist/) });
    }
    expect((await readReviewedDeployments({ workspaceId: "other-ws" })).reservations).toEqual([]);
    expect(await deploymentReservation({ workspaceId: "other-ws", deploymentId: row.deploymentId })).toBeUndefined();
    expect((await only()).state).toBe("held");
  });
});

describe("a teardown of the reserved environment", () => {
  /** One teardown in the platform ledger, with its times in minutes from now. */
  async function teardown(status: string, at: { started?: number; finished?: number } = {}, input: Record<string, unknown> = {}): Promise<string> {
    const { operation } = await repos.operations.create(h.db!, { workspaceId: ws, principal: { kind: "user", id: "admin", name: "admin" },
      proposal: { capability: "infrastructure.destroy", scope: { workspaceId: ws, projectId, environmentId }, input: { environmentId }, ...input }, status: "approved", approvalRequired: false } as Parameters<typeof repos.operations.create>[1]);
    await becomes(operation.id, status, at);
    return operation.id;
  }
  const becomes = (id: string, status: string, at: { started?: number; finished?: number } = {}) => h.db!.query(`update platform.operations set status=$2, started_at = coalesce(clock_timestamp() + $3::float8 * interval '1 minute', started_at),
    finished_at = clock_timestamp() + $4::float8 * interval '1 minute' where id=$1`, [id, status, at.started ?? null, at.finished ?? null]);
  const held = async () => { vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on"); await lapse(); };
  const pass = async () => { await lapse(); return runReviewedDispatch(); };

  it("that was approved but has not begun: the reservation waits, and starts by itself when the teardown is cancelled", async () => {
    await held();
    const id = await teardown("approved");
    expect(await pass()).toMatchObject({ waiting: 1 });
    expect(await only()).toMatchObject({ state: "held", waitReason: "teardown_active", lastTeardown: null });
    await becomes(id, "cancelled", { finished: 0 });
    expect(await pass()).toMatchObject({ dispatched: 1 });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });

  it("that was approved and never used: it stops counting when its approval expires", async () => {
    await held();
    const id = await teardown("approved");
    expect(await pass()).toMatchObject({ waiting: 1 });
    await h.db!.query("update platform.operations set expires_at = clock_timestamp() - interval '1 second' where id=$1", [id]);
    expect(await pass()).toMatchObject({ dispatched: 1 });
  });

  it.each(["succeeded", "failed", "uncertain"])("that began and %s: the reservation waits for its end, then gives the environment back", async (result) => {
    await requireProductApproval();
    await held();
    const id = await teardown("running", { started: 0 });
    expect(await pass()).toMatchObject({ waiting: 1 });
    expect(await only()).toMatchObject({ state: "held", waitReason: "teardown_active" });
    await becomes(id, result, { finished: 0 });
    expect(await pass()).toMatchObject({ released: 1 });
    expect(await only()).toMatchObject({ state: "released", reason: "target_changed", resourcesCleared: "not_started" });
    expect((await environment()).active_deployment_id).toBeNull();
    expect(gateway.startDeploy).not.toHaveBeenCalled();
  });

  it("approved between the consumer's check and its claim: the ledger refuses the claim, and the bound operation ends with the reservation", async () => {
    await held();
    let id = "";
    setReviewedDispatchDepsForTests({ startEvidence: async () => ({ state: evidence }), teardown: async (row) => {
      const before = await repos.operations.environmentTeardown(h.db!, row.workspaceId, row.environmentId);
      id ||= await teardown("approved");
      return before;
    } });
    expect(await pass()).toMatchObject({ waiting: 1, dispatched: 0, failed: 0 });
    const row = await only();
    expect(row).toMatchObject({ state: "held", waitReason: "teardown_active", startAuthorized: false });
    expect((await h.store.getOperation(ws, row.operationId!))).toMatchObject({ status: "approved" });
    setReviewedDispatchDepsForTests({ startEvidence: async () => ({ state: evidence }) });
    await becomes(id, "succeeded", { started: 0, finished: 0 });
    expect(await pass()).toMatchObject({ released: 1 });
    expect((await h.store.getOperation(ws, row.operationId!))).toMatchObject({ status: "cancelled" });
    expect(gateway.startDeploy).not.toHaveBeenCalled();
  });

  it("starts although a reservation is waiting there", async () => {
    await held();
    const startDestroy = vi.fn(async () => ({ started: true as const }));
    // The recorded plan a destroy needs is proven elsewhere. The claim in the ledger is the real one.
    const claim = async (input: { workspaceId: string; operationId: string; holder: string }) =>
      h.store.claimForExecution({ workspaceId: input.workspaceId, id: input.operationId, expectedDigest: op.proposalDigest, holder: input.holder });
    setBridgeDepsForTests({ workflows: { ...gateway, startDestroy } as never, broker: async () => ({ ...h.broker, beginExecution: claim }) as never });
    const { startApprovedDestroy } = await import("@/lib/bridge/destroy");
    const op = (await h.store.getOperation(ws, await teardown("approved", {}, { planDigest: "a".repeat(64) })))!;
    expect(await request("admin", () => startApprovedDestroy(op as never))).toEqual({ delivered: true });
    expect(startDestroy).toHaveBeenCalledTimes(1);
    expect((await h.store.getOperation(ws, op.id))!.status).toBe("running");
    expect(await pass()).toMatchObject({ waiting: 1, dispatched: 0 });
  });

  it("whose state cannot be read: a waiting reservation does not start, and is tried again", async () => {
    await held();
    setReviewedDispatchDepsForTests({ startEvidence: async () => ({ state: evidence }), teardown: async () => { throw new Error("ledger unavailable"); } });
    expect(await pass()).toMatchObject({ failed: 1, dispatched: 0 });
    setReviewedDispatchDepsForTests({ startEvidence: async () => ({ state: evidence }) });
    expect(await pass()).toMatchObject({ dispatched: 1 });
  });

  it("reserves nothing while one is approved, running, unconfirmed or unreadable, in the plan and in execute", async () => {
    const plan = () => request("editor", async () => (await runAction("deploy.plan", actor("editor"), {}, { mode: "plan" })).plan!);
    const refused = async (why: RegExp) => {
      expect(await click()).toMatchObject({ ok: false, error: expect.stringMatching(why) });
      expect((await plan()).blocked).toMatch(why);
      expect(await reservations()).toEqual([]);
    };
    const id = await teardown("approved");
    await refused(/teardown of Beta is approved or running/);
    await becomes(id, "running", { started: -10 });
    await refused(/teardown of Beta is approved or running/);
    expect(await repos.operations.environmentTeardown(h.db!, `other-${ws}`, environmentId)).toEqual({ active: null, lastBegan: null, unconfirmed: null });
    await becomes(id, "uncertain", { finished: -9 });
    await refused(/without a confirmed result/);
    const real = h.db!;
    (globalThis as PlatformHolder).__zenithPlatformDb = Promise.resolve(new Proxy(real, { get: (target, key) => key === "query" ? async (text: string, params: unknown[]) => {
      if (text.includes("with teardown as")) throw new Error("ledger unavailable");
      return target.query(text, params);
    } : Reflect.get(target, key) }));
    await refused(/cannot check whether Beta is being torn down/);
    (globalThis as PlatformHolder).__zenithPlatformDb = Promise.resolve(real);
    // A later confirmed teardown answers for the unconfirmed one. It is the one this reservation knows, so it does not stop it.
    const later = await teardown("succeeded", { started: -5, finished: -4 });
    expect(await click()).toMatchObject({ ok: true });
    expect(await only()).toMatchObject({ state: "dispatched", lastTeardown: later });
  });

  it("reserves nothing against a revision that was just torn down, until the record says so", async () => {
    await click();
    const first = await only();
    await workerFinishes(first.operationId!, "succeeded"); await aged(first.operationId!); await pass();
    await teardown("succeeded", { started: -2, finished: -1 });
    const { reviewedTarget } = await import("@/lib/bridge/reviewed-reserve");
    expect(await request("editor", () => reviewedTarget(actor("editor"), q.environment(environmentId)!))).toMatchObject({ ok: false, error: expect.stringMatching(/just torn down/) });
    const { reviewedDeploymentPass } = await import("@/lib/bridge/reviewed-pass");
    await reviewedDeploymentPass();
    expect((await environment()).deployed_revision_id).toBeNull();
    expect(await click()).toMatchObject({ ok: true, data: { status: "dispatched" } });
  });
});

describe("an operation that was reopened after a restore", () => {
  it("starts once its new round is approved", async () => {
    h.setEngine(scriptedEngine("reviewed-v1", () => requireApproval(1, "admin")));
    await click();
    const row = await only();
    await h.db!.query("update platform.operations set approval_round=approval_round+1 where id=$1", [row.operationId]);
    await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ waiting: 1, failed: 0 });
    expect(await act("deploy.approve", { deploymentId: row.deploymentId }, "admin")).toMatchObject({ ok: true, data: { status: "dispatched" } });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });
});

describe("rollback", () => {
  it("reserves the earlier revision once and starts it as a rollback", async () => {
    await click();
    const first = await only();
    await workerFinishes(first.operationId!, "succeeded"); await aged(first.operationId!); await lapse(); await runReviewedDispatch();
    await pg.exec(`update public.projects set version=version+1, data=jsonb_set(data,'{workingManifest,services,0,port}','8080')`);
    await click();
    const second = (await reservations())[0];
    await workerFinishes(second.operationId!, "succeeded"); await aged(second.operationId!); await lapse(); await runReviewedDispatch();
    stored.push(...await rows("select * from public.revision_manifests"));
    const [a, b] = await Promise.all([act("deploy.rollback", { toRevisionId: first.revisionId }), act("deploy.rollback", { toRevisionId: first.revisionId })]);
    expect([a, b].find((r) => r.ok) ?? [a, b]).toMatchObject({ ok: true });
    const [back] = await reservations();
    expect(back).toMatchObject({ kind: "rollback", revisionId: first.revisionId, previousRevisionId: second.revisionId, state: "dispatched" });
    expect(await reservations()).toHaveLength(3);
    expect((await operations()).filter((op) => op.capability === "deployment.rollback")).toHaveLength(1);
    expect(gateway.startDeploy).toHaveBeenCalledTimes(3);
  });
});

describe("a rollback the records do not allow", () => {
  const back = (mode: "plan" | "execute", revision: string) => request("editor", async () => runAction("deploy.rollback", actor("editor"), { toRevisionId: revision }, { mode }));
  async function served() {
    await click();
    const first = await only();
    await workerFinishes(first.operationId!, "succeeded"); await aged(first.operationId!); await lapse(); await runReviewedDispatch();
    await pg.exec(`update public.projects set version=version+1, data=jsonb_set(data,'{workingManifest,services,0,port}','8080')`);
    await click();
    const second = (await reservations())[0];
    await workerFinishes(second.operationId!, "succeeded"); await aged(second.operationId!); await lapse(); await runReviewedDispatch();
    stored.push(...await rows("select * from public.revision_manifests"));
    return first.revisionId;
  }
  it("is refused in the plan and at the click, before anything is reserved", async () => {
    const revision = await served();
    admission = { ok: false, reason: "web cannot be rolled back: no release of that revision was proven." };
    expect((await back("plan", revision)).plan).toMatchObject({ blocked: expect.stringMatching(/no release of that revision/) });
    expect((await back("execute", revision)).result).toMatchObject({ ok: false, error: expect.stringMatching(/no release of that revision/) });
    expect(await reservations()).toHaveLength(2);
  });
  it("reads the real records by default, and refuses when they cannot be read", async () => {
    const revision = await served();
    const { rollbackAdmission: _fake, ...rest } = bridgeDeps();
    const real = (await import("@/lib/server/rollback-baseline")).readRollbackAdmission;
    setBridgeDepsForTests({ ...rest, rollbackAdmission: (input) => real(h.db!, input) });
    expect((await back("execute", revision)).result).toMatchObject({ ok: false, error: expect.stringMatching(/^web cannot be rolled back/) });
    setBridgeDepsForTests({ ...rest, rollbackAdmission: async () => { throw new Error("away"); } });
    expect((await back("plan", revision)).plan).toMatchObject({ blocked: expect.stringMatching(/could not be read/) });
    expect((await back("execute", revision)).result).toMatchObject({ ok: false, error: expect.stringMatching(/could not be read/) });
    expect(await reservations()).toHaveLength(2);
  });
});

describe("the ordinary pipeline outside the beta", () => {
  it("repairs a proposal whose process stopped before the record learned its operation", async () => {
    vi.stubEnv("ZENITH_BETA_PROFILE", "off");
    const propose = h.broker.propose.bind(h.broker);
    await stopsAt((reached) => { vi.spyOn(h.broker, "propose").mockImplementationOnce(async (...args) => { await propose(...args); return reached(); }); },
      () => act("deploy.apply"));
    const [orphan] = await rows<{ id: string; data: Record<string, unknown> }>("select id, data from public.deployments");
    expect(orphan.data).not.toHaveProperty("operationId");
    expect(await request("editor", () => repairUnboundDeployments())).toBe(0); // still young: its request may be running
    const later = Date.now() + 11 * 60_000;
    expect(await request("editor", () => repairUnboundDeployments(undefined, later))).toBe(1);
    expect((await deployment(orphan.id)).data).toMatchObject({ operationId: (await operations())[0].id, workflowStartedAt: expect.any(String) });
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
    expect(await request("editor", async () => db().deployments.length)).toBe(1);
  });

  it("is repaired by the scheduled pass, which ends a record nothing was ever proposed for", async () => {
    vi.stubEnv("ZENITH_BETA_PROFILE", "off");
    // The rows a request leaves when it stops between its own record and the proposal.
    await rows("insert into public.revisions (id, workspace_id, project_id, number, created_at) values ('r-1',$1,$2,1,now())", [ws, projectId]);
    await rows("insert into public.deployments (id, workspace_id, project_id, environment_id, revision_id, status, created_at, data) values ('d-1',$1,$2,$3,'r-1','planning',now(),$4)", [ws, projectId, environmentId,
      JSON.stringify({ executor: "workflow", steps: [], outputs: [], changeSummary: "2 added", estCostDeltaUsd: 0, actor: { type: "user", id: "editor", name: "editor" } })]);
    await pg.exec("update public.environments set active_deployment_id = 'd-1'");
    expect(await reviewedDeploymentPass()).toMatchObject({ claimed: 0, repaired: 0 });
    await pg.exec("update public.deployments set created_at = clock_timestamp() - interval '11 minutes'");
    expect(await reviewedDeploymentPass()).toMatchObject({ claimed: 0, repaired: 1 });
    const [row] = await rows<{ status: string; data: Record<string, unknown> }>("select status, data from public.deployments");
    expect(row).toMatchObject({ status: "failed", data: { error: expect.stringMatching(/Nothing was started/) } });
    expect((await environment()).active_deployment_id).toBeNull();
  });
});
