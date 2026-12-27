/**
 * Review findings on the deployment queue. Same fixture as reviewed-dispatch.test.ts: real actions, migrations and broker
 * over PGlite; the workflow gateway and the start evidence are fakes. Each test states the behaviour the queue should have.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActionContext, ActionResult } from "@/lib/actions/core";
import type { DeployWorkflowInput } from "@/lib/workflows/types";
import { tempDataDir } from "../_support/data-dir";
import { productSqlClient } from "../_support/product-sql-client";
import { BETA_TARGET_ENV, seedVerifiedConnection } from "../_support/aws-target";

tempDataDir("zenith-reviewed-dispatch-");
vi.stubEnv("ZENITH_STORE", "postgres");
/** Manifests, for the blocking read. There is no server here; the event read only hints at a number the insert corrects. */
const stored: Record<string, unknown>[] = [];
vi.mock("@/lib/db/pg/sync-rest", async (original) => ({ ...(await original<typeof import("@/lib/db/pg/sync-rest")>()), restSync: (call: { table: string; path: string }) => ({ rows: call.table === "revision_manifests" ? stored.filter((row) => call.path.includes(String(row.revision_id))) : [] }) }));
const workflows = vi.fn<(id: string) => unknown>();
vi.mock("@/lib/workflows/client", async (original) => ({ ...(await original<object>()), workflowClient: async () => ({ withDeadline: (_at: number, fn: () => unknown) => fn(), workflow: { getHandle: (id: string) => workflows(id) } }) }));
const { runAction } = await import("@/lib/actions/core");
await import("@/lib/actions/defs");
const { loadSnapshot, resetPgClient } = await import("@/lib/db/postgres-store");
const { runWithSnapshot } = await import("@/lib/db/request-snapshot");
const { flushPendingAsync, q } = await import("@/lib/db/store");
const { setBridgeDepsForTests } = await import("@/lib/bridge/deps");
const { repos } = await import("@/lib/controlplane/db");
const { runReviewedDispatch, setReviewedDispatchDepsForTests } = await import("@/lib/bridge/reviewed-dispatch");
const { readReviewedDeployments } = await import("@/lib/db/pg/reviewed-deployment");
const { reviewedDeploymentPass } = await import("@/lib/bridge/reviewed-pass");
const { releaseReservation } = await import("@/lib/ops/reviewed-deployments");
const { reviewToken } = await import("@/lib/actions/defs/reviewed-deploy");
const { createBroker, setPlatformBrokerForTests } = await import("@/lib/capabilities/platform");
const { productRoleResolver, productScopeResolver } = await import("@/lib/capabilities/product-adapters");
const { allowDecision, closeSharedPgliteAfterAll, makeHarness, scriptedEngine } = await import("../capabilities/support");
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

/** One platform operation of this environment, with its ledger times in minutes from now. */
async function ledger(capability: string, { status, started, finished, input = {} }: { status: string; started?: number; finished?: number; input?: Record<string, unknown> }): Promise<string> {
  const { operation } = await repos.operations.create(h.db!, { workspaceId: ws, principal: { kind: "user", id: "editor", name: "editor" },
    proposal: { capability, scope: { workspaceId: ws, projectId, environmentId }, input }, status: "approved", approvalRequired: false } as Parameters<typeof repos.operations.create>[1]);
  await h.db!.query("update platform.operations set status=$2, started_at = clock_timestamp() + $3::float8 * interval '1 minute', finished_at = clock_timestamp() + $4::float8 * interval '1 minute' where id=$1", [operation.id, status, started ?? null, finished ?? null]);
  return operation.id;
}

describe("a reservation and a teardown of the same environment", () => {
  /** Revision 1 runs; a change to it is reserved while dispatch is off. */
  async function reservedChange() {
    await click();
    const first = await only();
    await workerFinishes(first.operationId!, "succeeded"); await aged(first.operationId!); await lapse(); await runReviewedDispatch();
    expect((await environment()).deployed_revision_id).toBe(first.revisionId);
    stored.push(...await rows("select * from public.revision_manifests"));
    await pg.exec(`update public.projects set version=version+1, data=jsonb_set(data,'{workingManifest,services,0,port}','8080')`);
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off");
    expect(await click()).toMatchObject({ ok: true, data: { status: "held" } });
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    gateway.startDeploy.mockClear();
    await lapse();
  }
  it("control: without a teardown the reserved change starts", async () => {
    await reservedChange();
    await runReviewedDispatch();
    expect(gateway.startDeploy).toHaveBeenCalledTimes(1);
  });
  it("does not start a reserved change after the environment it was reviewed against was torn down", async () => {
    await reservedChange();
    await ledger("infrastructure.destroy", { status: "succeeded", started: 0, finished: 0.001 });
    await runReviewedDispatch();
    expect(gateway.startDeploy).not.toHaveBeenCalled();
  });
  it("does not start a reserved change while that environment's teardown is running", async () => {
    await reservedChange();
    await ledger("infrastructure.destroy", { status: "running", started: 0 });
    await runReviewedDispatch();
    expect(gateway.startDeploy).not.toHaveBeenCalled();
  });
  it("does not reserve a new deployment while the environment's teardown is running", async () => {
    await ledger("infrastructure.destroy", { status: "running", started: 0 });
    expect(await click()).toMatchObject({ ok: false });
    expect(gateway.startDeploy).not.toHaveBeenCalled();
  });
});

describe("an environment whose only deployment never started", () => {
  it("can be deleted once that deployment was cancelled", async () => {
    await rows("insert into public.environments (id, workspace_id, project_id, class, connection_id, data) select 'other', workspace_id, project_id, class, connection_id, data || '{\"name\":\"Other\"}' from public.environments where id=$1", [environmentId]);
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off");
    await click();
    const held = await only();
    expect(await act("deploy.cancel", { deploymentId: held.deploymentId })).toMatchObject({ ok: true });
    expect(await only()).toMatchObject({ state: "cancelled", resourcesCleared: "not_started" });
    expect(await act("env.delete", { environmentId }, "admin")).toMatchObject({ ok: true });
  });
  it("can be deleted once a confirmed teardown gave its place back, also when no resource was ever recorded", async () => {
    await rows("insert into public.environments (id, workspace_id, project_id, class, connection_id, data) select 'other', workspace_id, project_id, class, connection_id, data || '{\"name\":\"Other\"}' from public.environments where id=$1", [environmentId]);
    await click();
    const row = await only();
    await workerFinishes(row.operationId!, "failed"); await aged(row.operationId!); await lapse(); await runReviewedDispatch();
    await ledger("infrastructure.destroy", { status: "succeeded", started: -1, finished: 0 });
    await reviewedDeploymentPass();
    expect(await only()).toMatchObject({ outcome: "failed", resourcesCleared: "teardown" });
    expect(await act("env.delete", { environmentId }, "admin")).toMatchObject({ ok: true });
  });
});

describe("an interrupted ordinary deployment whose operation ended before anyone bound it", () => {
  const interrupted = async (status: string) => {
    await rows("insert into public.revisions (id, workspace_id, project_id, number, created_at) values ('r-1',$1,$2,1,now())", [ws, projectId]);
    await rows("insert into public.deployments (id, workspace_id, project_id, environment_id, revision_id, status, created_at, data) values ('d-1',$1,$2,$3,'r-1','planning',now() - interval '20 minutes',$4)", [ws, projectId, environmentId,
      JSON.stringify({ executor: "workflow", steps: [], outputs: [], changeSummary: "2 added", estCostDeltaUsd: 0, actor: { type: "user", id: "editor", name: "editor" } })]);
    await ledger("deployment.deploy", { status, finished: -5, input: { deploymentId: "d-1", revisionId: "r-1" } });
  };
  it.each(["rejected", "cancelled", "expired", "failed"])("%s: the record ends", async (status) => {
    vi.stubEnv("ZENITH_BETA_PROFILE", "off");
    await interrupted(status);
    await reviewedDeploymentPass(); await reviewedDeploymentPass();
    expect((await deployment("d-1")).status).not.toBe("planning");
  });
  it("leaves the environment open to the next reviewed deployment, at the latest once it is cancelled", async () => {
    await interrupted("rejected");
    await reviewedDeploymentPass(); await reviewedDeploymentPass();
    await act("deploy.cancel", { deploymentId: "d-1" });
    expect(await click()).toMatchObject({ ok: true });
  });
});

describe("a reservation whose operation was reopened after a restore", () => {
  it("waits for the new approval instead of failing every pass", async () => {
    vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off"); await click(); vi.stubEnv("ZENITH_CLOUD_DISPATCH", "on");
    const row = await only();
    await expire(inHours(-1)); await lapse(); await runReviewedDispatch(); // proposes and binds, then waits
    await expire(inHours(24));
    const [op] = await operations();
    await h.db!.query("update platform.operations set status='awaiting_approval', approval_required=true, approval_round=approval_round+1 where id=$1", [op.id]);
    await lapse();
    expect(await runReviewedDispatch()).toMatchObject({ claimed: 1, waiting: 1, failed: 0 });
    expect(await only()).toMatchObject({ deploymentId: row.deploymentId, state: "held", waitReason: "awaiting_approval" });
  });
});

describe("the operator's look at Temporal", () => {
  it("asks about the workflow that was really started, also for an operation reopened after a restore", async () => {
    gateway.startDeploy.mockRejectedValueOnce(new Error("connection reset"));
    evidence = "unconfirmed";
    await click();
    const row = await only(), op = (await h.store.getOperation(ws, row.operationId!))!;
    await h.broker.markUncertain({ workspaceId: ws, operationId: op.id, reason: "The claim lapsed." });
    // The retained start of an operation from recovery epoch 1: its workflow id carries the epoch.
    const { digest } = await import("@/lib/controlplane/digest");
    const { START_CONFIG } = await import("@/lib/controlplane/db/repos/workflow-start-intents");
    const args = { workspaceId: ws, operationId: op.id, projectId, environmentId, revisionId: row.revisionId, deploymentId: row.deploymentId, connectionId: "linked-aws", preApproved: true, build: false };
    const hashes = { proposalDigest: op.proposalDigest, inputDigest: op.inputDigest, argumentsDigest: digest(args) };
    const running = `op-${op.id}-e1`;
    const binding = { format: "zenith.workflow-start.v1", kind: "deploy", arguments: args, namespace: "default", endpointDigest: "a".repeat(64), taskQueue: "zenith", workflowType: "infrastructureDeployWorkflow",
      workflowId: running, recoveryEpoch: 1, ...hashes, sourceDigest: digest(hashes), configDigest: digest(START_CONFIG) };
    await h.db!.query("insert into platform.workflow_start_intents (workspace_id, operation_id, binding, binding_digest, phase, attempt_id, attempted_at) values ($1,$2,$3::text::jsonb,$4,'attempted','00000000-0000-4000-8000-000000000001',clock_timestamp())", [ws, op.id, JSON.stringify(binding), digest(binding)]);
    const { get } = await import("@/lib/controlplane/db/repos/workflow-start-intents");
    expect((await get(h.db!, ws, op.id))?.binding.workflowId).toBe(running);
    workflows.mockImplementation((id: string) => {
      if (id === running) return { describe: async () => ({ status: { name: "RUNNING" } }) };
      return { describe: async () => { throw Object.assign(new Error("not found"), { name: "WorkflowNotFoundError" }); } };
    });
    await expect(releaseReservation({ workspaceId: ws, deploymentId: row.deploymentId, note: "looks gone" }, "operator-1")).rejects.toMatchObject({ status: 409 });
    expect((await environment()).active_deployment_id).toBe(row.deploymentId);
  });
});

describe("a deployment whose start was lost by a restore of the platform ledger", () => {
  /** The backup holds the operation as approved; it was claimed, sent and acknowledged after that. The operator then abandons it. */
  async function restored() {
    await click();
    const row = await only();
    expect(row).toMatchObject({ state: "dispatched" });
    await h.db!.query("update platform.operations set status='approved', started_at=null, lease_holder=null, lease_until=null, lease_scope=null, fence_token=null where id=$1", [row.operationId]);
    await h.db!.query("insert into platform.recovery_items (id, workspace_id, epoch, kind, ref, environment_id, prior_state, allowed) values ($1,$2,0,'operation',$3,$4,'approved','{resume,abandon}')",
      [`ri_${row.operationId!.replace(/[^a-f0-9]/g, "").padEnd(40, "0").slice(0, 40)}`, ws, row.operationId, environmentId]);
    expect(await h.store.cancelOperation({ workspaceId: ws, id: row.operationId!, reason: "Abandoned after a restore.", actor: { kind: "user", id: "operator", name: "operator" } })).toBeTruthy();
    evidence = "never_sent"; // the restored ledger has no trace of the attempt either
    await lapse(); await runReviewedDispatch();
    return only();
  }
  it("keeps its place: the ledger cannot prove that nothing started", async () => {
    expect((await restored()).resourcesCleared).toBeNull();
  });
  it("does not leave the environment free to delete, and can still be torn down", async () => {
    await rows("insert into public.environments (id, workspace_id, project_id, class, connection_id, data) select 'other', workspace_id, project_id, class, connection_id, data || '{\"name\":\"Other\"}' from public.environments where id=$1", [environmentId]);
    const row = await restored();
    const { nothingRanSinceTeardown } = await import("@/lib/bridge/deployment-places");
    expect.soft(await nothingRanSinceTeardown(h.db!, { workspaceId: ws, environmentId })).toBe(false);
    expect.soft(await repos.operations.latestAttemptedRevision(h.db!, ws, environmentId)).toBe(row.revisionId);
    expect.soft(await act("env.delete", { environmentId }, "admin")).toMatchObject({ ok: false });
  });
});

describe("an approved teardown that was interrupted before its workflow was sent", () => {
  it("changed nothing, so it does not stop the environment's next deployment for good", async () => {
    const id = await ledger("infrastructure.destroy", { status: "uncertain", started: -30, finished: -20 });
    await h.db!.query("insert into platform.workflow_start_intents (workspace_id, operation_id, binding, binding_digest) values ($1,$2,$3::text::jsonb,$4)",
      [ws, id, JSON.stringify({ format: "zenith.workflow-start.v1", arguments: { workspaceId: ws, operationId: id }, workflowId: `op-${id}` }), "b".repeat(64)]);
    expect(await click()).toMatchObject({ ok: true });
  });
});
