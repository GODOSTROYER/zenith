/**
 * Build output is saved while the worker waits for the build, with nobody looking.
 * Journal: the file store. Platform store: PGlite. Policy: the real engine. CloudWatch and credentials are doubles.
 */
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockClient } from "aws-sdk-client-mock";
import { CloudWatchLogsClient, GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import type { DriverContext } from "@/lib/drivers/types";
import type { BuildPort, BuildResult } from "@/lib/execution";
import type { ProviderOutput } from "@/lib/view/deployment-log-journal";
import { tempDataDir } from "../_support/data-dir";
import { ADA, BO, MIN, NOW, PROJECT, UUID, fakeCredentials, getLogEvents, seedLaunch, seedPlatform, seedProduct } from "../api/_live-signals";

tempDataDir("zenith-build-log-collection-", { fast: true });
process.env.ZENITH_STORE = "file";
const store = await import("@/lib/db/store");
const { openPlatformDb, repos } = await import("@/lib/controlplane/db");
const { setLiveDepsForTests } = await import("@/lib/observability/live");
const { buildLogAccess, resetBuildLogsForTests } = await import("@/lib/observability/build-logs");
const { buildLogScope } = await import("@/lib/observability/live-scope");
const { BUILD_LOG_ACTOR, collectingBuildLogs } = await import("@/lib/platform/build-log-collection");
const { createBroker } = await import("@/lib/capabilities/platform");
const { MemoryBrokerStore } = await import("@/lib/capabilities/memory-store");
const { productScopeResolver } = await import("@/lib/capabilities/product-adapters");
const { currentProductRoleResolver } = await import("@/lib/capabilities/current-product-roles");
const { loadPolicyEngine } = await import("@/lib/policy");
const { systemClock } = await import("@/lib/capabilities/ports");

const logs = mockClient(CloudWatchLogsClient);
let sql: Awaited<ReturnType<typeof openPlatformDb>>;
const broker = () => createBroker({ store: new MemoryBrokerStore(), scopes: productScopeResolver(), roles: currentProductRoleResolver(), clock: systemClock, policy: () => loadPolicyEngine(),
  signer: { ready: async () => undefined, sign: async () => "g" } as never });

beforeAll(async () => { sql = await openPlatformDb({ kind: "pglite" }); await seedPlatform(sql, repos); });
afterAll(async () => { setLiveDepsForTests(undefined); await sql.close(); });
beforeEach(async () => {
  logs.reset(); resetBuildLogsForTests();
  const seed = seedProduct();
  seed.deployments[0].status = "applying"; seed.deployments[0].endedAt = undefined;
  store.resetDb(seed);
  await seedLaunch(sql);
  const b = broker();
  setLiveDepsForTests({ sql, credentials: fakeCredentials([]), authorize: async (capability, scope, principal) => {
    const read = await b.authorizeRead({ capability, scope, input: {} }, principal, { audience: "worker" });
    return read.decision.outcome === "allow" ? read.claims : undefined;
  } });
});

const ctx = (over: Partial<DriverContext> = {}) => ({ provider: "aws", region: "us-east-1", workspaceId: "ws-a", environmentId: "env-a", operationId: "op-a", session: {}, signal: new AbortController().signal, log: () => undefined, tags: {}, now: () => new Date(), ...over }) as unknown as DriverContext;
const OK: BuildResult = { status: "succeeded", digest: `sha256:${"a".repeat(64)}`, imageUri: "r/x@sha256:a" };
const handle = { buildId: `${PROJECT}:${UUID}` } as Awaited<ReturnType<BuildPort["startBuild"]>>;
const portThat = (wait: () => Promise<BuildResult>) => ({ build: { startBuild: async () => handle, waitForBuild: wait } as BuildPort });
const later = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const recorded = (id = "dep-a") => store.readEvents(id).flatMap((e) => e.type === "log" ? [e.line] : []);
const waitWith = (refresh: () => Promise<ProviderOutput>, ms = 30) => collectingBuildLogs(portThat(async () => { await later(ms); return OK; }), { refresh, everyMs: 5, afterMs: 60 }).build.waitForBuild(ctx(), handle, { timeoutMs: 1000 });

describe("while the worker waits for a build", () => {
  it("saves its output, and keeps on for the last lines after the build has ended", async () => {
    logs.on(GetLogEventsCommand).callsFake(getLogEvents({ [`/aws/codebuild/${PROJECT} ${UUID}`]: [{ timestamp: NOW - 80 * MIN, message: "step one\n" }, { timestamp: NOW - 79 * MIN, message: "npm ERR! broken\n" }] }));
    const ports = collectingBuildLogs(portThat(async () => OK), { everyMs: 20 });
    expect(await ports.build.waitForBuild(ctx(), handle, { timeoutMs: 1000 })).toBe(OK);
    await vi.waitFor(() => expect(recorded()).toEqual(["step one", "npm ERR! broken", "The build failed."]), 8000);
    expect(recorded("dep-b")).toEqual([]);
  });

  it.each([
    ["never answers", () => new Promise<never>(() => undefined)],
    ["is rejected", () => Promise.reject(new Error("collector failed"))],
    ["throws", () => { throw new Error("collector failed"); }],
  ])("neither fails nor holds up the build when collection %s", async (_, refresh) => {
    const started = Date.now();
    expect(await waitWith(refresh)).toBe(OK);
    expect(Date.now() - started).toBeLessThan(1000);
    const failure = new Error("the build port's own error");
    await expect(collectingBuildLogs(portThat(async () => { throw failure; }), { refresh }).build.waitForBuild(ctx(), handle, { timeoutMs: 1000 })).rejects.toBe(failure);
    await later(20); // an unhandled rejection would fail the run
  });

  it("a deployment it cannot find leaves the build alone", async () => {
    const refresh = vi.fn(async (): Promise<ProviderOutput> => ({ state: "collecting" }));
    for (const other of [{ operationId: "op-none" }, { operationId: "op-b" }, { workspaceId: "ws-b" }, { environmentId: "env-b" }, { operationId: undefined }, { provider: "gcp" as const }])
      expect(await collectingBuildLogs(portThat(async () => OK), { refresh, everyMs: 5, afterMs: 20 }).build.waitForBuild(ctx(other), handle, { timeoutMs: 1000 })).toBe(OK);
    await later(40);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("shares one collector between the builds of an operation, and it stops", async () => {
    let running = 0, most = 0;
    const refresh = vi.fn(async (): Promise<ProviderOutput> => { most = Math.max(most, ++running); await later(3); running--; return { state: "collecting" }; });
    const ports = collectingBuildLogs(portThat(async () => { await later(40); return OK; }), { refresh, everyMs: 5, afterMs: 40 });
    await Promise.all([1, 2, 3].map(() => ports.build.waitForBuild(ctx(), handle, { timeoutMs: 1000 })));
    expect(refresh.mock.calls.length).toBeGreaterThan(1);
    expect(most).toBe(1);
    await later(120);
    const calls = refresh.mock.calls.length;
    await later(60);
    expect(refresh).toHaveBeenCalledTimes(calls);
  });

  it("gives up on an answer that will not change by itself", async () => {
    const refresh = vi.fn(async (): Promise<ProviderOutput> => ({ state: "unavailable", reason: { code: "access_refused", message: "", fix: "", retryable: false } }));
    expect(await waitWith(refresh, 60)).toBe(OK);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("is part of the worker's composition", () => {
    expect(readFileSync("src/lib/platform/execution.ts", "utf8")).toContain("...collectingBuildLogs(createReleasePorts({ db: opts.db, azure, managed }))");
  });
});

describe("the real policy", () => {
  it("lets Zenith's collector and a member read, and nobody from another workspace", async () => {
    const as = (actor: Parameters<typeof buildLogScope>[1]) => buildLogAccess(buildLogScope("ws-a", actor, store.q.deployment("dep-a")!)!);
    expect(await as(BUILD_LOG_ACTOR)).toEqual({ allowed: true });
    expect(await as({ type: "user", id: ADA.id, name: ADA.name })).toEqual({ allowed: true });
    expect(await as({ type: "user", id: BO.id, name: BO.name })).toMatchObject({ allowed: false });
  });
});
