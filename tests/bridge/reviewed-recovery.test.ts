/**
 * What the scheduled pass gives back: interrupted ordinary deployments, one by one,
 * and places in the limits after a confirmed teardown. Real migrations, product SQL
 * and platform ledger (PGlite); no workflow, no worker and no cloud. A teardown here
 * is its ledger row, so only the rule that reads it is proven, not the teardown.
 */
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { tempDataDir } from "../_support/data-dir";
import { productSqlClient } from "../_support/product-sql-client";

tempDataDir("zenith-reviewed-recovery-");
vi.stubEnv("ZENITH_STORE", "postgres");
vi.mock("@/lib/db/pg/sync-rest", async (original) => ({ ...(await original<typeof import("@/lib/db/pg/sync-rest")>()), restSync: () => ({ rows: [] }) }));
const { resetPgClient } = await import("@/lib/db/postgres-store");
const { setBridgeDepsForTests } = await import("@/lib/bridge/deps");
const { repos } = await import("@/lib/controlplane/db");
const { digest } = await import("@/lib/controlplane/digest");
const startIntents = await import("@/lib/controlplane/db/repos/workflow-start-intents");
const { reviewedDeploymentPass } = await import("@/lib/bridge/reviewed-pass");
const { nothingRanSinceTeardown } = await import("@/lib/bridge/deployment-places");
const { setReviewedDispatchDepsForTests } = await import("@/lib/bridge/reviewed-dispatch");
const { claimReviewedDeployments, advanceReviewedDeployment, controlReviewedDeployment, readReviewedDeployments, writeReviewedDeployHold } = await import("@/lib/db/pg/reviewed-deployment");
const { createBroker, setPlatformBrokerForTests } = await import("@/lib/capabilities/platform");
const { productRoleResolver, productScopeResolver } = await import("@/lib/capabilities/product-adapters");
const { allowDecision, closeSharedPgliteAfterAll, makeHarness, scriptedEngine } = await import("../capabilities/support");
closeSharedPgliteAfterAll();

let pg: PGlite;
let h: Awaited<ReturnType<typeof makeHarness>>;
let ws: string;
type PlatformHolder = { __zenithPlatformDb?: Promise<unknown> };
/** Fails the next writes or reads that match, as a broken row does. */
let broken: ((text: string, params: unknown[]) => boolean) | undefined;
const client = productSqlClient(async (text, params) => {
  if (broken?.(text, params)) throw new Error("fixture: this row cannot be handled");
  return (await pg.query<Record<string, unknown>>(text, params)).rows;
});
const rows = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows;
const projectId = "portfolio";
const manifest = { version: 1, services: [], resources: [], routes: [], bindings: [] };
const inventory = (connection: string) => rows("insert into public.aws_inventory_readings (workspace_id, connection_id, outcome, observed_at, regions) values ($1,$2,'complete',clock_timestamp(),'{us-east-1}')", [ws, connection]);
const addEnvironment = (id: string) => rows("insert into public.environments (id, workspace_id, project_id, class, connection_id, data) values ($1,$2,$3,'staging','linked-aws',$4)", [id, ws, projectId,
  JSON.stringify({ name: id, managementMode: "zenith_managed", policies: { approvalRequired: false, allowStatefulDeletion: false }, region: "us-east-1", expiresAt: "2099-01-01T00:00:00.000Z" })]);
const environment = async (id: string) => (await rows<{ active_deployment_id: string | null; deployed_revision_id: string | null; version: number }>("select active_deployment_id, deployed_revision_id, version::int from public.environments where id=$1", [id]))[0];

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec("create role service_role nologin; create role anon nologin; create role authenticated nologin;");
  for (const file of ["0001_system_of_record.sql", "0027_product_flush_atomic.sql", "0032_reviewed_deployment_outbox.sql", "0034_reviewed_deployment_lifecycle.sql", "0035_environment_lifetime_and_inventory.sql"])
    await pg.exec(readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8"));
});
afterAll(async () => { resetPgClient(); await pg.close(); vi.unstubAllEnvs(); });

let count = 0;
beforeEach(async () => {
  broken = undefined;
  vi.stubEnv("ZENITH_CLOUD_DISPATCH", "off");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://product.invalid");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "fixture");
  vi.stubGlobal("fetch", async () => new Response("[]", { status: 200 })); // the audit log only
  resetPgClient(client);
  ws = `ws-recovery-${++count}-${Date.now()}`;
  h = await makeHarness({ kind: "pglite", engine: scriptedEngine("recovery-v1", () => allowDecision()) });
  h.broker = createBroker({ ...h.deps, scopes: productScopeResolver(), roles: productRoleResolver() });
  setPlatformBrokerForTests(h.broker);
  setBridgeDepsForTests({});
  (globalThis as PlatformHolder).__zenithPlatformDb = Promise.resolve(h.db);
  await pg.exec(`truncate public.workspaces, public.members, public.connections, public.projects, public.environments, public.revisions, public.revision_manifests,
    public.deployments, public.deployment_events, public.reviewed_deployment_outbox, public.workspace_versions, public.aws_inventory_readings cascade;
    update public.reviewed_deployment_limits set max_running_environments=5, max_running_environments_per_workspace=1;`);
  await rows("insert into public.workspaces (id, workspace_id, slug, name) values ($1,$1,'demo','Demo')", [ws]);
  for (const id of ["editor", "admin"]) await rows("insert into public.members (id, workspace_id, email, role, data) values ($1,$2,$3,$1,'{}')", [id, ws, `${id}@example.test`]);
  await rows("insert into public.connections (id, workspace_id, provider, status, data) values ('linked-aws',$1,'aws','healthy','{\"platformConnectionId\":\"link\",\"label\":\"AWS\",\"region\":\"us-east-1\"}')", [ws]);
  await rows("insert into public.projects (id, workspace_id, slug, name, data) values ($1,$2,'portfolio','Portfolio',$3)", [projectId, ws, JSON.stringify({ workingManifest: manifest, origin: { type: "blank" } })]);
  await inventory("linked-aws");
});
afterEach(() => { delete (globalThis as PlatformHolder).__zenithPlatformDb; setBridgeDepsForTests(null); setReviewedDispatchDepsForTests(null); setPlatformBrokerForTests(null); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** A platform operation of one environment, with the ledger times given in minutes from now. */
async function operation(capability: string, environmentId: string, { status, started, finished, input = {}, author = "editor" }: { status: string; started?: number; finished?: number; input?: Record<string, unknown>; author?: string }): Promise<string> {
  const { operation: op } = await repos.operations.create(h.db!, { workspaceId: ws, principal: { kind: "user", id: author, name: author },
    proposal: { capability, scope: { workspaceId: ws, projectId, environmentId }, input }, status: "approved", approvalRequired: false } as Parameters<typeof repos.operations.create>[1]);
  await h.db!.query("update platform.operations set status=$2, started_at = clock_timestamp() + $3::float8 * interval '1 minute', finished_at = clock_timestamp() + $4::float8 * interval '1 minute' where id=$1", [op.id, status, started ?? null, finished ?? null]);
  return op.id;
}

/** The retained start of an operation, as `prepare` writes it for a deploy, and the item a restore opens for an operation that was in flight. */
async function startIntent(op: string, phase: "prepared" | "attempted") {
  const args = startIntents.snapshotWorkflowArguments("deploy", { workspaceId: ws, operationId: op, projectId, environmentId: "one", revisionId: "r-1", deploymentId: "d-1", connectionId: "linked-aws", preApproved: true, build: false });
  const proposalDigest = "b".repeat(64), inputDigest = "c".repeat(64), argumentsDigest = digest(args);
  const binding = { kind: "deploy", arguments: args, namespace: "default", endpointDigest: "d".repeat(64), taskQueue: "zenith", format: "zenith.workflow-start.v1", workflowType: startIntents.WORKFLOW_START_TYPES.deploy,
    workflowId: `op-${op}`, argumentsDigest, proposalDigest, inputDigest, sourceDigest: digest({ proposalDigest, inputDigest, argumentsDigest }), configDigest: digest(startIntents.START_CONFIG) };
  await h.db!.query("insert into platform.workflow_start_intents (workspace_id, operation_id, binding, binding_digest) values ($1,$2,$3::text::jsonb,$4)", [ws, op, JSON.stringify(binding), digest(binding)]);
  if (phase === "attempted") await h.db!.query("update platform.workflow_start_intents set phase='attempted', attempt_id='00000000-0000-4000-8000-000000000001', attempted_at=clock_timestamp() where operation_id=$1", [op]);
}
const restoredItem = (op: string, environmentId: string) => h.db!.query("insert into platform.recovery_items (id, workspace_id, epoch, kind, ref, environment_id, prior_state, allowed) values ($1,$2,0,'operation',$3,$4,'running','{keep_uncertain}')",
  [`ri_${op.replace(/[^a-f0-9]/g, "").padEnd(40, "0").slice(0, 40)}`, ws, op, environmentId]);

describe("interrupted ordinary deployments", () => {
  /** The rows a request leaves when it stops between its own record and the operation, each in its own environment, oldest first. */
  async function interrupted(id: string, author: string, minutesAgo: number) {
    await addEnvironment(`env-${id}`);
    await rows("insert into public.revisions (id, workspace_id, project_id, number, created_at) values ($1,$2,$3,$4,now())", [`r-${id}`, ws, projectId, minutesAgo]);
    await rows("insert into public.deployments (id, workspace_id, project_id, environment_id, revision_id, status, created_at, data) values ($1,$2,$3,$4,$5,'planning',clock_timestamp() - $6::float8 * interval '1 minute',$7)", [id, ws, projectId, `env-${id}`, `r-${id}`, minutesAgo,
      JSON.stringify({ executor: "workflow", steps: [], outputs: [], changeSummary: "1 added", estCostDeltaUsd: 0, actor: { type: "user", id: author, name: author } })]);
    await rows("update public.environments set active_deployment_id=$1 where id=$2", [id, `env-${id}`]);
  }
  const deployment = async (id: string) => (await rows<{ status: string; data: Record<string, unknown> }>("select status, data from public.deployments where id=$1", [id]))[0];
  const proposed = (id: string, author: string, extra: Partial<Parameters<typeof operation>[2]> = {}) => operation("deployment.deploy", `env-${id}`, { status: "approved", input: { deploymentId: id, revisionId: `r-${id}` }, author, ...extra });

  it("one whose operation cannot be read leaves the ones after it their turn, is counted, and is tried again", async () => {
    await interrupted("d-1", "editor", 40); await interrupted("d-2", "editor", 30);
    const op = await proposed("d-1", "editor", { status: "awaiting_approval" });
    const read = vi.spyOn(h.broker, "getOperationDetail").mockRejectedValueOnce(new Error("unreadable"));
    expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 1, failed: 1 });
    expect((await deployment("d-2")).status).toBe("failed");
    expect((await deployment("d-1"))).toMatchObject({ status: "planning", data: expect.not.objectContaining({ operationId: expect.anything() }) });
    read.mockRestore();
    expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 1, failed: 0 });
    expect(await deployment("d-1")).toMatchObject({ status: "awaiting_approval", data: { operationId: op } });
  });

  it("one that cannot be saved leaves the ones after it their turn, and is counted", async () => {
    await interrupted("d-1", "editor", 40); await interrupted("d-2", "editor", 30);
    broken = (text, params) => /zenith_product_flush/.test(text) && JSON.stringify(params).includes('\\"id\\":\\"d-1\\"');
    expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 1, failed: 1 });
    expect((await deployment("d-1")).status).toBe("planning");
    expect((await deployment("d-2")).status).toBe("failed");
    expect((await environment("env-d-2")).active_deployment_id).toBeNull();
  });

  it.each([["has left the workspace", "delete from public.members where id='editor'"], ["may only read now", "update public.members set role='viewer' where id='editor'"]])("one whose author %s is ended: the operation first, then the record", async (_name, change) => {
    await interrupted("d-1", "editor", 40); await interrupted("d-2", "admin", 30);
    const op = await proposed("d-1", "editor");
    await pg.exec(change);
    expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 2, failed: 0 });
    expect((await h.store.getOperation(ws, op))!.status).toBe("cancelled");
    expect(await deployment("d-1")).toMatchObject({ status: "failed", data: { operationId: op, error: expect.stringMatching(/can no longer deploy.*Nothing was started/) } });
    expect((await environment("env-d-1")).active_deployment_id).toBeNull();
    expect((await deployment("d-2")).status).toBe("failed");
    expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 0, failed: 0 });
  });

  it("one that already started is not ended when its author loses access; the record learns its operation", async () => {
    await interrupted("d-1", "editor", 40);
    const op = await proposed("d-1", "editor", { status: "running", started: -30 });
    await pg.exec("delete from public.members where id='editor'");
    expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 1, failed: 0 });
    expect((await h.store.getOperation(ws, op))!.status).toBe("running");
    expect(await deployment("d-1")).toMatchObject({ status: "planning", data: { operationId: op } });
    expect((await environment("env-d-1")).active_deployment_id).toBe("d-1");
  });

  it("one whose operation was cancelled before anyone claimed it ends as cancelled, and says that nothing started; one that ran does not", async () => {
    await interrupted("d-1", "editor", 40); await interrupted("d-2", "editor", 30);
    const op = await proposed("d-1", "editor", { status: "cancelled", finished: -20 });
    await proposed("d-2", "editor", { status: "failed", started: -30, finished: -20 });
    expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 2, failed: 0 });
    expect(await deployment("d-1")).toMatchObject({ status: "cancelled", data: { operationId: op, error: expect.stringMatching(/Nothing was started/) } });
    expect((await environment("env-d-1")).active_deployment_id).toBeNull();
    expect((await deployment("d-2")).data.error ?? "").not.toMatch(/Nothing was started/);
  });

  describe("whose operation ran and ended, though the worker never wrote the record", () => {
    /** One deployment, and its operation with the ledger's outcome. */
    async function ended(status: string, author = "editor", finished = -20) {
      await interrupted("d-1", author, 40);
      const op = await proposed("d-1", author, { status, started: -30, finished });
      await h.db!.query("update platform.operations set error = 'the ledger says why' where id=$1 and status <> 'succeeded'", [op]);
      return op;
    }
    it.each([["failed", "failed"], ["cancelled", "cancelled"], ["succeeded", "succeeded"]])("%s: ends with that outcome and gives the environment back", async (status, recorded) => {
      const op = await ended(status);
      expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 1, failed: 0 });
      const { status: now, data } = await deployment("d-1");
      expect({ now, op: data.operationId, error: data.error }).toEqual({ now: recorded, op, error: status === "succeeded" ? undefined : "the ledger says why" });
      expect(await environment("env-d-1")).toMatchObject({ active_deployment_id: null, deployed_revision_id: status === "succeeded" ? "r-d-1" : null });
      expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 0, failed: 0 });
    });

    it("needs nobody's access: its author may have left", async () => {
      await ended("failed");
      await pg.exec("delete from public.members where id='editor'");
      expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 1, failed: 0 });
      expect(await deployment("d-1")).toMatchObject({ status: "failed", data: { error: "the ledger says why" } });
    });

    it("just now: the worker's own record comes first, and the next pass looks again", async () => {
      const op = await ended("failed", "editor", 0);
      expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 0, failed: 0 });
      expect(await deployment("d-1")).toMatchObject({ status: "planning", data: expect.not.objectContaining({ operationId: expect.anything() }) });
      await h.db!.query("update platform.operations set finished_at = clock_timestamp() - interval '2 minutes' where id=$1", [op]);
      expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 1, failed: 0 });
      expect((await deployment("d-1")).status).toBe("failed");
    });

    it("succeeded, but something else was published there since: its revision is not", async () => {
      await ended("succeeded");
      await rows("insert into public.revisions (id, workspace_id, project_id, number, created_at) values ('r-later',$1,$2,99,now())", [ws, projectId]);
      await pg.exec("update public.environments set deployed_revision_id='r-later', active_deployment_id=null where id='env-d-1'");
      expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 1, failed: 0 });
      expect(await deployment("d-1")).toMatchObject({ status: "cancelled", data: { error: expect.stringMatching(/^Superseded/) } });
      expect((await environment("env-d-1")).deployed_revision_id).toBe("r-later");
    });

    it.each([
      ["with a start that was never sent: it ends as not started", "prepared", false, "failed", /Nothing was started/],
      ["with a start that was attempted: it stays open and says that the outcome is unknown", "attempted", false, "planning", /outcome of this deployment is uncertain/],
      ["in a restored ledger: the retained start proves nothing", "prepared", true, "planning", /outcome of this deployment is uncertain/],
    ] as const)("uncertain, %s", async (_name, phase, restored, status, error) => {
      const op = await ended("uncertain");
      await startIntent(op, phase);
      if (restored) await restoredItem(op, "env-d-1");
      expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 1, failed: 0 });
      expect(await deployment("d-1")).toMatchObject({ status, data: { operationId: op, error: expect.stringMatching(error) } });
      expect((await environment("env-d-1")).active_deployment_id).toBe(status === "failed" ? null : "d-1");
    });
  });

  it("a list of interrupted deployments that cannot be read is a counted failure, not an empty one", async () => {
    broken = (text) => /from public\."deployments".*order by/.test(text);
    expect(await reviewedDeploymentPass()).toMatchObject({ repaired: 0, failed: 1 });
  });
});

describe("a place in the limits", () => {
  const token = (n: number) => String(n).repeat(64);
  async function hold(environmentId: string, n: number) {
    const [e] = await rows<{ version: number; deployed: string | null }>("select version::int, deployed_revision_id as deployed from public.environments where id=$1", [environmentId]);
    return writeReviewedDeployHold({ workspaceId: ws, projectId, environmentId, actorId: "editor", reviewedToken: token(n),
      witness: { projectVersion: 1, environmentVersion: e.version, connectionVersion: 1, connectionId: "linked-aws", previousRevisionId: e.deployed, estimatedCostDeltaUsd: 1 } },
    async (request) => (await rows<{ result: unknown }>("select public.zenith_hold_reviewed_deployment($1::jsonb) as result", [JSON.stringify(request)]))[0].result);
  }
  /** Reserve, start and end one deployment, as the dispatcher records it. */
  async function run(environmentId: string, n: number, result: "succeeded" | "failed", minutes: { started: number; finished: number }, notStarted = false) {
    const held = await hold(environmentId, n);
    if (held.outcome !== "held") throw new Error(held.outcome);
    const op = await operation("deployment.deploy", environmentId, { status: result, ...minutes });
    const [row] = await claimReviewedDeployments({ holder: "test", dispatch: true, deploymentId: held.deploymentId });
    for (const step of [{ step: "bind", operationId: op }, { step: "authorize" }, { step: "settle", result, reason: `operation_${result}`, notStarted }] as const)
      expect(["bound", "authorized", "settled"]).toContain((await advanceReviewedDeployment(row, step)).outcome);
    return held;
  }
  const teardown = (environmentId: string, started: number, status = "succeeded") => operation("infrastructure.destroy", environmentId, { status, started, finished: started + 1 });
  const resource = async (environmentId: string, status: "active" | "deleted") => {
    const row = await repos.resources.upsertDesired(h.db!, { workspaceId: ws, projectId, environmentId, status, node: { address: `managed/${environmentId}`, kind: "container_service", provider: "aws", region: "us-east-1",
      nativeType: "aws:ecs_service", ownership: "managed", spec: {}, origin: [], dependsOn: [], specDigest: "a".repeat(64), labels: {} } } as unknown as Parameters<typeof repos.resources.upsertDesired>[1]);
    return (next: "active" | "deleted") => repos.resources.setStatus(h.db!, ws, row.id, next);
  };
  const cleared = async () => (await readReviewedDeployments({ workspaceId: ws })).reservations.map((r) => r.resourcesCleared);
  const full = { outcome: "quota_exceeded", limit: "workspace_environments", maximum: 1 };
  beforeEach(async () => { await addEnvironment("one"); await addEnvironment("two"); });

  it("is kept by a first deployment that ran and failed, until a teardown is confirmed", async () => {
    await run("one", 1, "failed", { started: -60, finished: -50 });
    const mark = await resource("one", "active");
    await reviewedDeploymentPass();
    expect(await hold("two", 2)).toEqual(full);

    await teardown("one", -40, "failed"); await teardown("one", -35, "uncertain");
    await reviewedDeploymentPass();
    expect(await hold("two", 2)).toEqual(full);

    await teardown("one", -30);
    await reviewedDeploymentPass();
    expect(await hold("two", 2)).toEqual(full); // a managed resource is still recorded

    await mark("deleted");
    expect(await reviewedDeploymentPass()).toMatchObject({ failed: 0 });
    expect(await cleared()).toEqual(["teardown"]);
    expect(await hold("two", 2)).toMatchObject({ outcome: "held" });
  });

  it("is given back by a confirmed teardown of a running environment, which then runs nothing", async () => {
    const live = await run("one", 1, "succeeded", { started: -60, finished: -50 });
    expect((await environment("one")).deployed_revision_id).toBe(live.outcome === "held" && live.revisionId);
    expect(await hold("two", 2)).toEqual(full);
    await teardown("one", -30);
    await reviewedDeploymentPass();
    expect((await environment("one")).deployed_revision_id).toBeNull();
    expect(await hold("two", 2)).toMatchObject({ outcome: "held" });
  });

  describe("of an unconfirmed start, whose retained intent says that no attempt was made", () => {
    const follow = async (restored: boolean) => {
      const held = await hold("one", 1);
      if (held.outcome !== "held") throw new Error(held.outcome);
      const op = await operation("deployment.deploy", "one", { status: "uncertain", started: -20, finished: -10 });
      await startIntent(op, "prepared");
      if (restored) await restoredItem(op, "one");
      const [row] = await claimReviewedDeployments({ holder: "test", dispatch: true, deploymentId: held.deploymentId });
      for (const step of [{ step: "bind", operationId: op }, { step: "authorize" }, { step: "uncertain", reason: "start_unconfirmed" }] as const) await advanceReviewedDeployment(row, step);
      await pg.exec("update public.reviewed_deployment_outbox set next_attempt_at = clock_timestamp(), lease_holder = null, lease_until = null");
      return held.deploymentId;
    };
    const state = async (deploymentId: string) => (await readReviewedDeployments({ workspaceId: ws, deploymentId, limit: 1 })).reservations[0];
    it("is given back: it never started", async () => {
      const deploymentId = await follow(false);
      expect(await reviewedDeploymentPass()).toMatchObject({ settled: 1 });
      expect(await state(deploymentId)).toMatchObject({ state: "settled", outcome: "failed", reason: "start_never_sent", resourcesCleared: "not_started" });
      expect((await environment("one")).active_deployment_id).toBeNull();
    });
    it("is kept when the intent came back in a restore: the lost time may hold its start", async () => {
      const deploymentId = await follow(true);
      expect(await reviewedDeploymentPass()).toMatchObject({ settled: 0, uncertain: 1 });
      expect(await state(deploymentId)).toMatchObject({ state: "uncertain", resourcesCleared: null });
      expect((await environment("one")).active_deployment_id).toBe(deploymentId);
    });
    it("is kept when that cannot be read", async () => {
      const deploymentId = await follow(false);
      const sql = h.db!;
      (globalThis as PlatformHolder).__zenithPlatformDb = Promise.resolve({ ...sql, query: async (text: string, params?: readonly unknown[]) => {
        if (/platform\.recovery_items/.test(text)) throw new Error("ledger unavailable");
        return sql.query(text, params);
      } });
      expect((await reviewedDeploymentPass()).settled).toBe(0);
      expect(await state(deploymentId)).toMatchObject({ state: "uncertain", resourcesCleared: null });
    });
  });

  it("is not given back by a teardown that began before the last change ended, or of another environment", async () => {
    await run("one", 1, "failed", { started: -60, finished: -20 });
    await teardown("one", -30); await teardown("two", -10);
    await reviewedDeploymentPass();
    expect(await hold("two", 2)).toEqual(full);
    expect(await cleared()).toEqual([null]);
  });

  it("is not given back while any change there is still running", async () => {
    await run("one", 1, "failed", { started: -60, finished: -50 });
    await operation("drift.repair", "one", { status: "running", started: -40 });
    await teardown("one", -30);
    await reviewedDeploymentPass();
    expect(await hold("two", 2)).toEqual(full);
  });

  it("is taken again by the next deployment, which needs its own teardown", async () => {
    await run("one", 1, "failed", { started: -60, finished: -50 });
    await teardown("one", -40);
    await reviewedDeploymentPass();
    await run("one", 2, "failed", { started: -30, finished: -20 });
    await reviewedDeploymentPass();
    expect(await hold("two", 3)).toEqual(full);
    await teardown("one", -10);
    await reviewedDeploymentPass();
    expect(await hold("two", 3)).toMatchObject({ outcome: "held" });
  });

  it("is given back at once by a deployment that never started, however it ended", async () => {
    const held = await hold("one", 1);
    if (held.outcome !== "held") throw new Error(held.outcome);
    expect(await hold("two", 2)).toEqual(full);
    await controlReviewedDeployment({ workspaceId: ws, deploymentId: held.deploymentId, actorId: "editor" }, { command: "cancel" });
    await run("two", 2, "failed", { started: -60, finished: -50 }, true);
    expect(await cleared()).toEqual(["not_started", "not_started"]);
    expect(await hold("one", 3)).toMatchObject({ outcome: "held" });
  });

  it.each([
    ["was refused before its first attempt", { status: "failed", started: -60, finished: -50 }, "never_sent", "not_started"],
    ["was interrupted before its first attempt", { status: "uncertain", started: -60, finished: -50 }, "never_sent", "not_started"],
    ["ended before anybody claimed it", { status: "cancelled", finished: -50 }, "never_sent", "not_started"],
    ["was sent and failed", { status: "failed", started: -60, finished: -50 }, "acknowledged", null],
    ["was sent, unconfirmed, and failed", { status: "failed", started: -60, finished: -50 }, "unconfirmed", null],
  ] as const)("the pass tells the store whether a deployment that %s left anything", async (_name, ended, evidence, expected) => {
    const held = await hold("one", 1);
    if (held.outcome !== "held") throw new Error(held.outcome);
    const [row] = await claimReviewedDeployments({ holder: "test", dispatch: true, deploymentId: held.deploymentId });
    await advanceReviewedDeployment(row, { step: "bind", operationId: await operation("deployment.deploy", "one", ended) });
    await advanceReviewedDeployment(row, { step: "authorize" });
    await advanceReviewedDeployment(row, { step: "dispatched", retrySeconds: 0 });
    setReviewedDispatchDepsForTests({ startEvidence: async () => ({ state: evidence }) });
    expect(await reviewedDeploymentPass()).toMatchObject({ settled: 1, failed: 0 });
    expect(await cleared()).toEqual([expected]);
  });

  it("is given back although a later deployment was refused before its first attempt", async () => {
    await run("one", 1, "succeeded", { started: -60, finished: -50 });
    await teardown("one", -30);
    await run("one", 2, "failed", { started: -20, finished: -19 }, true); // claimed, never sent, before a pass read the teardown
    await reviewedDeploymentPass();
    expect((await environment("one")).deployed_revision_id).toBeNull();
    expect(await hold("two", 2)).toMatchObject({ outcome: "held" });
  });

  describe("after a teardown, when an ordinary deployment there", () => {
    /** The start intent an operation got, and whether a restore had to judge the operation. */
    async function later(status: "failed" | "uncertain", phase: "prepared" | "attempted" | null, restored = false) {
      await run("one", 1, "succeeded", { started: -60, finished: -50 });
      await teardown("one", -30);
      const op = await operation("deployment.deploy", "one", { status, started: -20, finished: -19 });
      if (phase) await startIntent(op, phase);
      if (restored) await restoredItem(op, "one");
    }
    const proven = async () => nothingRanSinceTeardown(h.db!, { workspaceId: ws, environmentId: "one" });
    it.each([
      ["failed before its prepared start was sent", ["failed", "prepared"], true],
      ["was interrupted before its prepared start was sent", ["uncertain", "prepared"], true],
      ["failed after an attempt", ["failed", "attempted"], false],
      ["left no start intent", ["failed", null], false],
      ["was running in a restored backup", ["uncertain", "prepared", true], false],
    ] as [string, Parameters<typeof later>, boolean][])("%s", async (_name, ended, freed) => {
      await later(...ended);
      expect(await proven()).toBe(freed);
      await reviewedDeploymentPass();
      expect((await environment("one")).deployed_revision_id === null).toBe(freed);
      expect(await hold("two", 2)).toMatchObject(freed ? { outcome: "held" } : full);
    });
  });

  it("proves that nothing ran only from the ledger: never deployed, claimed and never sent, ran, unreadable", async () => {
    const proven = async () => nothingRanSinceTeardown(h.db!, { workspaceId: ws, environmentId: "one" });
    expect(await proven()).toBe(true);
    await run("one", 1, "failed", { started: -60, finished: -50 }, true);
    expect(await proven()).toBe(true);
    broken = (text) => /zenith_read_reviewed_deployments/.test(text);
    await expect(proven()).rejects.toThrow();
    broken = undefined;
    await run("one", 2, "failed", { started: -40, finished: -30 });
    expect(await proven()).toBe(false);
  });

  it("counts a change that a restore had to judge as one that may have run, although the restored ledger never saw it claimed", async () => {
    await run("one", 1, "failed", { started: -60, finished: -50 }, true);
    const op = await operation("deployment.deploy", "one", { status: "cancelled", finished: -20, input: { revisionId: "r-lost" } });
    const proven = async () => ({ empty: await nothingRanSinceTeardown(h.db!, { workspaceId: ws, environmentId: "one" }), attempted: await repos.operations.latestAttemptedRevision(h.db!, ws, "one") });
    expect(await proven()).toEqual({ empty: true, attempted: null });
    await restoredItem(op, "one");
    expect(await proven()).toEqual({ empty: false, attempted: "r-lost" });
    await teardown("one", -10);
    expect((await proven()).empty).toBe(true);
  });

  it.each([["never sent", "prepared", false, false], ["sent", "attempted", false, true], ["judged by a restore", "prepared", true, true]] as const)("a teardown without a confirmed result that was %s", async (_name, phase, restored, stops) => {
    const id = await operation("infrastructure.destroy", "one", { status: "uncertain", started: -30, finished: -20 });
    await startIntent(id, phase);
    if (restored) await restoredItem(id, "one");
    expect((await repos.operations.environmentTeardown(h.db!, ws, "one")).unconfirmed).toBe(stops ? id : null);
  });

  it("stays taken, and is counted, when the ledger cannot be read", async () => {
    await run("one", 1, "failed", { started: -60, finished: -50 });
    await teardown("one", -30);
    (globalThis as PlatformHolder).__zenithPlatformDb = Promise.resolve({ query: async () => { throw new Error("ledger unavailable"); } });
    expect(await reviewedDeploymentPass()).toMatchObject({ failed: 1 });
    expect(await hold("two", 2)).toEqual(full);
  });
});
