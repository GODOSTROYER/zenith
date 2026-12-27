/**
 * From a deployment that ran and failed to its place in the limits: real ledger, broker, worker activities, plan custody
 * up to its claim, and product SQL in one PGlite database. The cloud and OpenTofu are explicit fakes; no live execution.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Sql } from "@/lib/controlplane/types";
import type { Observation } from "@/lib/resources/types";

const platform = await vi.hoisted(async () => {
  (await import("../_support/data-dir")).tempDataDir("zenith-teardown-frees-");
  return { db: undefined as unknown };
});
vi.mock("@/lib/controlplane/db", async (original) => ({ ...await original<typeof import("@/lib/controlplane/db")>(), platformDb: async () => platform.db }));
// Whether the REST store and this database are one deployment is modeled, as in plan-artifact-product-authority.test.ts.
vi.mock("@/lib/controlplane/db/repos/workflow-start-deploy-authority", async (original) => ({ ...await original<typeof import("@/lib/controlplane/db/repos/workflow-start-deploy-authority")>(), assertFinalMcpProductTopology: async () => undefined }));

import { freeTornDownPlaces } from "@/lib/bridge/deployment-places";
import { requestDestroyReview, getDestroyReview } from "@/lib/capabilities/destroy-review";
import { setDestroyReviewDispatcherForTests } from "@/lib/capabilities/destroy-review-dispatch";
import { operationPlanReview } from "@/lib/controlplane/db/repos/operation-review";
import { repos } from "@/lib/controlplane/db";
import { writeDeliverySettlements, type DeliveryStartClosure } from "@/lib/controlplane/db/repos/cleanup-writer-barriers";
import { claim } from "@/lib/controlplane/db/repos/plan-artifacts";
import { resetPgClient } from "@/lib/db/postgres-store";
import { createExecutionActivities } from "@/lib/execution/activities";
import { createDestroyActivities } from "@/lib/execution/destroy";
import { createPlatformPorts } from "@/lib/execution/platform";
import { createRuntime } from "@/lib/execution/runtime";
import { createExecutionBroker } from "@/lib/platform/broker";
import { vaultCipherFromEnv } from "@/lib/secrets";
import { upgradeManifest } from "@/lib/resources/upgrade";
import { allowDecision, closeSharedPgliteAfterAll, makeHarness, scriptedEngine, sessionFor, sharedDatabase, user } from "../capabilities/support";
import { bucketManifest, change, connectionConfig, makePlan } from "../execution/fakes/fixtures";
import { createSqlPlanArtifactFixture, createWorld, type World } from "../execution/fakes/world";

closeSharedPgliteAfterAll();
const worlds: World[] = [];
const PRODUCT = ["0001_system_of_record.sql", "0027_product_flush_atomic.sql", "0032_reviewed_deployment_outbox.sql", "0034_reviewed_deployment_lifecycle.sql"];

beforeAll(async () => {
  const db = await sharedDatabase("pglite");
  platform.db = db;
  await db.exec("create role service_role nologin; create role anon nologin; create role authenticated nologin;");
  for (const file of PRODUCT) await db.exec(readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), "utf8"));
  resetPgClient({ rpc: async (name: string, args: { p_request: unknown }) =>
    ({ data: (await db.query<{ result: unknown }>(`select public.${name}($1::text::jsonb) as result`, [JSON.stringify(args.p_request)]))[0].result, error: null }) } as unknown as SupabaseClient);
}, 60_000);
afterAll(() => resetPgClient());
afterEach(() => { worlds.splice(0).forEach((w) => w.dispose()); setDestroyReviewDispatcherForTests(undefined); vi.unstubAllEnvs(); });

const buckets = (...names: string[]) => {
  const first = bucketManifest(names[0]);
  const v2 = upgradeManifest({ ...first, resources: names.flatMap((name) => bucketManifest(name).resources) }, { provider: "aws", region: "us-east-1" });
  return { ...v2, policies: { backup: "daily" as const, ...v2.policies, deletion: "allow" as const } };
};
const node = (name: string) => `object_store/${name}`;

async function setup() {
  const h = await makeHarness({ kind: "pglite", engine: scriptedEngine("allow-fixture", () => allowDecision()) });
  const db = h.db!;
  // An id that cloud resource names accept.
  const scope = { workspaceId: h.ids.wsA, projectId: h.ids.projA, environmentId: `env-${randomUUID()}` };
  h.world.environments.set(scope.environmentId, h.world.environments.get(h.ids.envAStg)!);
  const w = createWorld(); worlds.push(w);
  const env = w.product.base.environment, connectionId = `pconn_${randomUUID()}`;
  Object.assign(env, { id: scope.environmentId, class: "staging", connectionId: `conn_${randomUUID()}` });
  w.product.base.workspace.id = scope.workspaceId; w.product.base.project.id = scope.projectId;
  await repos.connections.create(db, { id: connectionId, workspaceId: scope.workspaceId, createdBy: "alice", config: connectionConfig });
  await repos.connections.recordVerification(db, { workspaceId: scope.workspaceId, id: connectionId, ok: true });
  vi.spyOn(w.connections, "resolve").mockResolvedValue(await repos.connections.get(db, scope.workspaceId, connectionId));
  // The product rows plan custody reads for itself.
  const { workspaceId: ws, projectId, environmentId } = scope, text = JSON.stringify;
  await db.query("insert into public.workspaces (id, workspace_id, slug, name) values ($1, $1, $1, 'W')", [ws]);
  await db.query("insert into public.members (id, workspace_id, email, role, data) values ('alice', $1, 'alice@example.test', 'admin', '{}'), ('erin', $1, 'erin@example.test', 'admin', '{}')", [ws]);
  await db.query("insert into public.connections (id, workspace_id, provider, status, data) values ($1, $2, 'aws', 'healthy', $3::text::jsonb)", [env.connectionId, ws, text({ region: env.region, platformConnectionId: connectionId })]);
  await db.query("insert into public.projects (id, workspace_id, slug, name, data) values ($1, $2, 'p', 'P', '{}')", [projectId, ws]);
  await db.query("insert into public.environments (id, workspace_id, project_id, class, connection_id, data, created_at) values ($1, $2, $3, 'staging', $4, $5::text::jsonb, clock_timestamp())",
    [environmentId, ws, projectId, env.connectionId, text({ name: env.name, region: env.region, baseDomain: env.baseDomain, policies: env.policies })]);
  let revisions = 0;
  const revise = async (...names: string[]) => {
    const id = `rev_${randomUUID()}`, number = ++revisions, manifest = buckets(...names);
    w.product.revisions.set(id, { id, number, manifest });
    await db.query("insert into public.revisions (id, workspace_id, project_id, number, data) values ($1, $2, $3, $4, '{}')", [id, ws, projectId, number]);
    await db.query("insert into public.revision_manifests (revision_id, workspace_id, manifest) values ($1, $2, $3::text::jsonb)", [id, ws, text(manifest)]);
    return id;
  };
  const ports = createPlatformPorts(db);
  const real = createExecutionBroker(db, async () => h.broker);
  // The final dispatch and the destroy credential need a held attempt on native PostgreSQL (plan-artifact-product-authority.test.ts); here they are fakes.
  const broker = { ...real, issueGrant: async (...args: Parameters<typeof real.issueGrant>) => {
    const op = (await ports.ops.get(args[0]))!;
    if ((args[3]?.capability ?? op.capability) !== "infrastructure.destroy") return real.issueGrant(...args);
    w.ops.seed(op);
    return w.broker.issueGrant(...args);
  } };
  const isolated = w.deps.planArtifacts!, sqlCustody = createSqlPlanArtifactFixture(w, db, real);
  const planArtifacts: typeof isolated = { ...sqlCustody, async consume(input, fn) {
    await claim(db, input, "attempt-1");
    return isolated.consume(input, fn);
  } };
  const deps = { ...w.deps, ...ports, product: w.product, connections: w.connections, broker, clock: () => h.clock.now(),
    limits: { heartbeatIntervalMs: 1000 }, planArtifacts };
  const activities = createExecutionActivities(deps);
  const destroy = createDestroyActivities(createRuntime(deps), { reviewBroker: async () => h.broker });
  setDestroyReviewDispatcherForTests(async () => undefined);
  // What the cloud holds. A destroy plan deletes exactly that, and an observation reads it.
  const cloud = new Set<string>();
  w.tofu.planFactory = (ws) => makePlan({ configDigest: ws.configDigest, lockDigest: ws.lockDigest,
    changes: [...cloud].sort().map((name) => change({ address: `aws_s3_bucket.${name}`, nodeAddress: node(name), type: "aws_s3_bucket", action: "delete", destroysData: true })) });
  w.drivers("aws", "aws:s3_bucket")!.observe = async (_ctx, n) => ({ address: n.address, presence: cloud.has(n.address.split("/")[1]) ? "present" : "missing",
    attributes: {}, source: "contract-test", observedAt: "2026-10-01T00:00:00Z", simulated: false } satisfies Observation);

  /** One deployment through the ledger and the activity that records desired resources. `created`: what the cloud made before it ended. */
  const deploy = async (revisionId: string, outcome: "succeeded" | "failed", created: string[], started = true) => {
    const { operation } = await h.broker.propose({ capability: "deployment.deploy", scope, input: { revisionId, deploymentId: `dep-${revisionId}` } }, user("alice"));
    if (!started) return operation;
    await ports.ops.transition({ workspaceId: scope.workspaceId, operationId: operation.id, to: "running" });
    expect((await activities.validateDesiredState({ operationId: operation.id })).problems).toEqual([]);
    for (const name of created) cloud.add(name);
    await ports.ops.transition({ workspaceId: scope.workspaceId, operationId: operation.id, to: outcome });
    if (outcome === "succeeded") {
      env.deployedRevisionId = revisionId;
      await db.query("update public.environments set deployed_revision_id = $2 where id = $1", [environmentId, revisionId]);
    }
    return operation;
  };
  let reviews = 0;
  const review = async () => {
    const requested = await requestDestroyReview(h.broker, scope, user("alice"), { idempotencyKey: `teardown-review-${++reviews}` });
    await destroy.reviewTeardown({ workspaceId: scope.workspaceId, operationId: requested.reviewOperationId }).catch(() => undefined);
    return requested.reviewOperationId;
  };
  /** The destroy workflow's steps, after a person approved exactly the reviewed plan. */
  const teardown = async (beforeApply = async () => {}) => {
    const found = await getDestroyReview(h.broker, scope, user("alice"), await review());
    if (!found.review || !("operationId" in found.review)) throw new Error(`No reviewed teardown: ${(await h.store.getOperation(scope.workspaceId, found.review!.reviewOperationId))?.error}`);
    const { operationId, planDigest } = found.review, op = (await h.store.getOperation(scope.workspaceId, operationId))!;
    await h.broker.approve({ workspaceId: scope.workspaceId, operationId, proposalDigest: op.proposalDigest, planDigest, semanticsDigest: operationPlanReview(op)?.semantics?.digest, approver: user("erin"), session: sessionFor("erin") });
    await ports.ops.transition({ workspaceId: scope.workspaceId, operationId, to: "running" });
    const lease = await activities.acquireLease({ operationId, scope: `env:${scope.environmentId}`, ttlMs: 60_000 });
    await destroy.planDestroyInfrastructure({ operationId, lease });
    await destroy.finalDestroyPlan({ operationId, approvedPlanDigest: planDigest, lease });
    await beforeApply();
    await destroy.applyDestroyInfrastructure({ operationId, planDigest, lease });
    cloud.clear();
    const verified = await destroy.verifyDestroyedInfrastructure({ operationId, planDigest, lease });
    await ports.ops.transition({ workspaceId: scope.workspaceId, operationId, to: verified.status === "passed" ? "succeeded" : "failed" });
    await ports.leases.release(lease);
    return { verified, addresses: (await ports.evidence.find({ workspaceId: scope.workspaceId, operationId: op.id, kind: "verification" }))?.summary.checks as { address: string }[] };
  };
  const rows = () => repos.resources.listByEnvironment(h.db as Sql, scope.workspaceId, scope.environmentId, { includeDeleted: true });
  return { h, w, scope, ports, activities, cloud, revise, deploy, review, teardown, rows };
}

/** The product half of a deployment that ran there and ended: it keeps its place until something proves the environment empty. */
const takePlace = ({ workspaceId, projectId, environmentId }: { workspaceId: string; projectId: string; environmentId: string }, revisionId: string, outcome: string) =>
  (platform.db as Sql).query(`insert into public.reviewed_deployment_outbox (workspace_id, project_id, environment_id, review_token, requested_by, revision_id, deployment_id, revision_number, connection_id,
    platform_connection_id, project_version, environment_version, connection_version, requires_approval, state, outcome, reason, ended_at, start_authorized_at)
    values ($1, $2, $3, $4, 'alice', $5, 'dep-' || $5, 1, 'c', 'pc', 1, 1, 1, true, 'settled', $6, 'operation_ended', clock_timestamp(), clock_timestamp())`, [workspaceId, projectId, environmentId, "a".repeat(64), revisionId, outcome]);
const taken = async (environmentId: string) => (await (platform.db as Sql).query("select 1 from public.zenith_reviewed_deployment_places() where environment_id = $1", [environmentId])).length === 1;
async function pass() { vi.stubEnv("ZENITH_STORE", "postgres"); try { return await freeTornDownPlaces(); } finally { vi.unstubAllEnvs(); } }

describe("teardown gives a place back", () => {
  it("after a first deployment that ran and failed", async () => {
    const f = await setup(), first = await f.revise("assets", "logs");
    await f.deploy(first, "failed", ["assets"]);
    await takePlace(f.scope, first, "failed");
    expect(await pass()).toEqual({ freed: 0, failed: 0 });
    const { verified, addresses } = await f.teardown();
    // `logs` was recorded and never made: it is read too, so its record does not keep the place.
    expect(verified).toMatchObject({ status: "passed", checks: 2 });
    expect(addresses.map((c) => c.address)).toEqual([node("assets"), node("logs")]);
    expect((await f.rows()).map((r) => r.status)).toEqual(["deleted", "deleted"]);
    expect(await taken(f.scope.environmentId)).toBe(true);
    expect(await pass()).toEqual({ freed: 1, failed: 0 });
    expect(await taken(f.scope.environmentId)).toBe(false);
  });

  it("only once what a later failed deployment made on top of a running one is gone too", async () => {
    const f = await setup(), first = await f.revise("assets");
    await f.deploy(first, "succeeded", ["assets"]);
    await takePlace(f.scope, first, "succeeded");
    await f.deploy(await f.revise("assets", "extra"), "failed", ["extra"]);
    const { addresses } = await f.teardown();
    expect(addresses.map((c) => c.address)).toEqual([node("assets"), node("extra")]);
    expect(await pass()).toEqual({ freed: 1, failed: 0 });
    expect(await taken(f.scope.environmentId)).toBe(false);
  });

  it("not when a deployment ran after it", async () => {
    const f = await setup(), first = await f.revise("assets");
    await f.deploy(first, "failed", ["assets"]);
    await takePlace(f.scope, first, "failed");
    await f.teardown();
    await f.deploy(await f.revise("assets"), "failed", ["assets"]);
    expect(await pass()).toEqual({ freed: 0, failed: 0 });
    expect(await taken(f.scope.environmentId)).toBe(true);
    await f.teardown();
    expect(await pass()).toEqual({ freed: 1, failed: 0 });
  });
});

describe("a teardown after an operation without a confirmed result", () => {
  const key = randomBytes(32).toString("hex");
  type Fixture = Awaited<ReturnType<typeof setup>>;
  /** The environment's two answers to "may a teardown be proposed here", and the one every other change asks. */
  async function gates({ scope }: Fixture) {
    const { environmentBusy, teardownBusy, teardownSettling } = await import("@/lib/actions/defs/env");
    const env = { id: scope.environmentId, projectId: scope.projectId };
    return { teardown: (await teardownBusy(scope, env.id))?.status ?? await teardownSettling(scope, env), other: (await environmentBusy(scope, env.id))?.status };
  }
  /** Its start was sent two hours ago, and then nobody could say what became of it. */
  async function lose({ h, scope, ports }: Fixture, id: string) {
    const attempt = randomUUID(), binding = JSON.stringify({ format: "zenith.workflow-start.v1", arguments: { workspaceId: scope.workspaceId, operationId: id }, endpointDigest: "a".repeat(64), namespace: "fixture", workflowId: `op-${id}` });
    await h.db!.query("insert into platform.workflow_start_intents (workspace_id, operation_id, binding, binding_digest, phase, attempt_id, attempted_at) values ($1, $2, $3::text::jsonb, $4, 'attempted', $5, clock_timestamp() - interval '2 hours')", [scope.workspaceId, id, binding, "b".repeat(64), attempt]);
    await ports.ops.markUncertain({ workspaceId: scope.workspaceId, operationId: id, reason: "The start could not be confirmed." });
  }
  const lostDeploy = async (f: Fixture) => {
    const revisionId = await f.revise("assets");
    const { operation } = await f.h.broker.propose({ capability: "deployment.deploy", scope: f.scope, input: { revisionId, deploymentId: `dep-${revisionId}` } }, user("alice"));
    await f.ports.ops.transition({ workspaceId: f.scope.workspaceId, operationId: operation.id, to: "running" });
    expect((await f.activities.validateDesiredState({ operationId: operation.id })).problems).toEqual([]);
    f.cloud.add("assets");
    await lose(f, operation.id);
    return operation.id;
  };
  const lostTeardown = async (f: Fixture) => {
    await f.deploy(await f.revise("assets"), "failed", ["assets"]);
    const review = (await getDestroyReview(f.h.broker, f.scope, user("alice"), await f.review())).review as { operationId: string; planDigest: string };
    const op = (await f.h.store.getOperation(f.scope.workspaceId, review.operationId))!;
    await f.h.broker.approve({ workspaceId: f.scope.workspaceId, operationId: op.id, proposalDigest: op.proposalDigest, planDigest: review.planDigest, semanticsDigest: operationPlanReview(op)?.semantics?.digest, approver: user("erin"), session: sessionFor("erin") });
    await f.ports.ops.transition({ workspaceId: f.scope.workspaceId, operationId: op.id, to: "running" });
    await lose(f, op.id);
    return op.id;
  };
  const settle = async (f: Fixture, answer: DeliveryStartClosure) => writeDeliverySettlements(f.h.db as Sql, { startClosure: async () => answer }, { cipher: vaultCipherFromEnv({ ZENITH_SECRET_KEY: key }), limit: 1000 });
  beforeEach(() => { vi.stubEnv("ZENITH_SECRET_KEY", key); vi.stubEnv("ZENITH_PLATFORM_BROKER_MEMORY", ""); });

  it.each([["deployment", lostDeploy], ["teardown", lostTeardown]] as const)("whose %s was lost: refused while its workflow may run, possible once that is closed, and nothing else is", async (kind, lost) => {
    const f = await setup(), id = await lost(f);
    for (const answer of ["open", "unknown"] as const) {
      await settle(f, answer);
      expect(await gates(f)).toEqual({ teardown: expect.stringMatching(/has not settled yet/), other: "uncertain" });
    }
    if (kind === "teardown") {
      const refused = await f.h.store.getOperation(f.scope.workspaceId, await f.review());
      expect(refused).toMatchObject({ status: "failed", error: expect.stringMatching(/cannot prove yet that it stopped/) });
    }
    await settle(f, "closed");
    expect(await gates(f)).toEqual({ teardown: undefined, other: "uncertain" });
    const before = await repos.operations.environmentTeardown(f.h.db as Sql, f.scope.workspaceId, f.scope.environmentId);
    expect(before.unconfirmed).toBe(kind === "teardown" ? id : null); // this is what refuses a new deployment
    expect((await f.teardown()).verified.status).toBe("passed");
    expect((await repos.operations.environmentTeardown(f.h.db as Sql, f.scope.workspaceId, f.scope.environmentId)).unconfirmed).toBeNull();
  });

  it("which was running in a restored backup: refused, although its workflow is closed", async () => {
    const f = await setup(), id = await lostTeardown(f);
    await f.h.db!.query("insert into platform.recovery_items (id, workspace_id, epoch, kind, ref, environment_id, prior_state, allowed) values ($1, $2, 0, 'operation', $3, $4, 'running', '{keep_uncertain}')",
      [`ri_${id.replace(/[^a-f0-9]/g, "").padEnd(40, "0").slice(0, 40)}`, f.scope.workspaceId, id, f.scope.environmentId]);
    await settle(f, "closed");
    expect(await gates(f)).toEqual({ teardown: "uncertain", other: "uncertain" });
    expect(await f.h.store.getOperation(f.scope.workspaceId, await f.review())).toMatchObject({ status: "failed", error: expect.stringMatching(/cannot prove yet that it stopped/) });
  });

  it("while somebody still holds the environment: refused", async () => {
    const f = await setup();
    await lostDeploy(f);
    await settle(f, "closed");
    const lease = (await f.ports.leases.acquire({ workspaceId: f.scope.workspaceId, scope: `env:${f.scope.environmentId}`, holder: "worker:late", ttlMs: 60_000 }))!;
    expect((await gates(f)).teardown).toBe("uncertain");
    await f.ports.leases.release(lease);
    expect((await gates(f)).teardown).toBeUndefined();
  });

  it("when the ledger or the inventory cannot be read: refused", async () => {
    const f = await setup(), real = platform.db as Sql;
    await lostTeardown(f);
    await settle(f, "closed");
    try {
      for (const [broken, teardown] of [[/operation_authority/, "authority_unavailable"], [/unknownHistory/, expect.stringMatching(/cannot check current deployment activity/)]] as const) {
        platform.db = { ...real, query: async (text: string, params?: readonly unknown[]) => { if (broken.test(text)) throw new Error("unreadable"); return real.query(text, params); } };
        expect((await gates(f)).teardown).toEqual(teardown);
      }
    } finally { platform.db = real; }
  });
});

describe("the revision a teardown compiles when nothing is deployed", () => {
  it("is the one of the latest deployment that recorded resources, not a later one that recorded none", async () => {
    const f = await setup();
    await f.deploy(await f.revise("assets"), "failed", ["assets"]);
    const { operation } = await f.h.broker.propose({ capability: "deployment.deploy", scope: f.scope, input: { revisionId: "rev-unusable", deploymentId: "dep-unusable" } }, user("alice"));
    await f.ports.ops.transition({ workspaceId: f.scope.workspaceId, operationId: operation.id, to: "running" });
    await f.ports.ops.transition({ workspaceId: f.scope.workspaceId, operationId: operation.id, to: "failed" });
    expect((await f.teardown()).verified.status).toBe("passed");
  });

  it("is never one that did not start: the review refuses and says what to do", async () => {
    const f = await setup();
    await f.deploy(await f.revise("assets"), "failed", [], false);
    const op = await f.h.store.getOperation(f.scope.workspaceId, await f.review());
    expect(op).toMatchObject({ status: "failed" });
    expect(op?.error).toMatch(/No deployment has run in this environment.*delete the environment/);
    expect(f.w.tofu.planCalls).toHaveLength(0);
  });

  it("is not taken again for an approved plan once another deployment ran: custody refuses the claim", async () => {
    const f = await setup();
    await f.deploy(await f.revise("assets"), "failed", ["assets"]);
    await expect(f.teardown(async () => { await f.deploy(await f.revise("assets"), "failed", []); })).rejects.toThrow(/Teardown did not start|changed/);
    expect(f.w.tofu.applyCalls).toHaveLength(0);
  });
});

describe("a resource that is deployed again after a teardown", () => {
  it("is recorded as desired again, never still deleted", async () => {
    const f = await setup(), first = await f.revise("assets");
    await f.deploy(first, "failed", ["assets"]);
    await f.teardown();
    const [gone] = await f.rows();
    expect(gone.status).toBe("deleted");

    const { operation } = await f.h.broker.propose({ capability: "deployment.deploy", scope: f.scope, input: { revisionId: first, deploymentId: "dep-again" } }, user("alice"));
    const operationId = operation.id;
    await f.ports.ops.transition({ workspaceId: f.scope.workspaceId, operationId, to: "running" });
    await f.activities.validateDesiredState({ operationId });
    const [planned] = await f.rows();
    expect(planned).toMatchObject({ id: gone.id, status: "planned" });
    // Use is counted from `createdAt`, so the time it did not exist is not.
    expect(Date.parse(planned.createdAt)).toBeGreaterThan(Date.parse(gone.updatedAt));
  });
});
