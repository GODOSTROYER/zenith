/**
 * Route, local filesystem and retained revision are real. The session lookup is
 * stubbed and background provider/notification boot is replaced by a no-op.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SessionUser } from "@/lib/auth/session";
import type { CloudConnection, Environment, Member, Project, Revision, Workspace } from "@/lib/domain/types";
import { tempDataDir } from "../../_support/data-dir";

const dataDir = tempDataDir("zenith-dashboard-replay-", { fast: true });
const filename = path.join(dataDir, "dashboard-observability.json");
process.env.ZENITH_STORE = "file";
const identity = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => identity.user }));
vi.mock("@/lib/server/boot", () => ({ ensureBoot: async () => undefined }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.mock("@/lib/ops/admission", () => ({ beginRequest: async () => ({
  traceparent: "00-00000000000000000000000000000001-0000000000000001-01",
  bindWorkspace: async () => undefined,
  run: (fn: () => Promise<unknown>) => fn(),
  finish: () => {},
}) }));

const { db, resetDb } = await import("@/lib/db/store");
const { emptyManifest } = await import("@/lib/domain/types");
const { previewThreshold } = await import("@/lib/view/dashboard-observability");
const handler = await import("@/app/api/environments/[id]/dashboard-observability/route");
const scope = { workspaceId: "ws-a", projectId: "project-a", environmentId: "sandbox-a", revisionId: "rev-a" };
const user = { id: "reader", email: "reader@demo.test", name: "Reader" };
const now = Date.now();
const at = (ago = 0) => new Date(now - ago).toISOString();
const manifest = () => ({
  ...emptyManifest(),
  services: ["web", "api", "cache"].map((id) => ({
    id, name: id, kind: "web" as const, size: "small" as const, ownership: "managed" as const, port: 3000, replicas: 1,
    source: { type: "image" as const, image: "synthetic.invalid/demo/image:1" }, env: [],
  })),
});
const workspace = (id: string): Workspace => ({ id, name: id, slug: id, createdAt: at() });
const project = (id: string, workspaceId: string): Project => ({ id, workspaceId, name: id, slug: id, workingManifest: manifest(), origin: { type: "blank" }, createdAt: at() });
const environment = (id: string, projectId: string, workspaceId: string, deployedRevisionId: string, klass: Environment["class"] = "sandbox"): Environment => ({
  id, projectId, name: id, class: klass, connectionId: "conn-" + workspaceId, region: "local", deployedRevisionId,
  baseDomain: "synthetic.invalid", policies: { approvalRequired: false, allowStatefulDeletion: false }, createdAt: at(),
});
const connection = (workspaceId: string): CloudConnection => ({ id: "conn-" + workspaceId, workspaceId, label: "Local fixture", provider: "sandbox", region: "local", status: "healthy", grantedPermissions: [], createdAt: at() });
const revision = (id: string, projectId: string): Revision => ({
  id, projectId, manifest: manifest(), number: 1, message: "Local fixture", author: { id: user.id, name: user.name, type: "user" }, createdAt: at(),
});
const member: Member = { ...user, workspaceId: scope.workspaceId, role: "viewer" };
const metric = (serviceId: string, name: string, v: number, age: number, origin = "service") =>
  ({ metric: name, serviceId, v, t: at(age), origin });
const log = (id: string, serviceId: string, ts: string, message: string, level = "warn") =>
  ({ id, serviceId, ts, level, message });
const capture = (patch: Record<string, unknown> = {}) => ({
  version: 1, scope, state: "recorded",
  metrics: [
    metric("web", "cpu", 0, 1_000), metric("web", "cpu", 99, 500, "gateway"),
    metric("api", "cpu", 62, 1_000), metric("cache", "cpu", 90, 10, "gateway"),
    metric("web", "errors", 1, 1_000), metric("api", "errors", 14, 18 * 60_000),
    ...[10, 40, 100, 200].map((n, i) => metric("web", "latency_p95", n, (4 - i) * 60_000)),
    metric("web", "latency_p95", 9000, -5_000), metric("api", "latency_p95", 456, 23_000),
  ],
  logs: [
    log("web-1", "web", at(15_000), "token=fixture-canary never display"),
    log("api-1", "api", at(1_000), "api record", "error"),
    log("not-deployed", "removed", at(1_000), "outside deployed manifest"),
  ],
  ...patch,
});
const write = (patch?: Record<string, unknown>) => fs.writeFile(filename, JSON.stringify(capture(patch)));
const endpoint = (id: string, query: string) => handler.GET(
  new NextRequest("http://localhost/api/environments/" + encodeURIComponent(id) + "/dashboard-observability?" + query),
  { params: Promise.resolve({ id }) },
);
const read = async (query = "kind=metrics", id = scope.environmentId) => {
  const response = await endpoint(id, query);
  expect(response.status).toBe(200);
  return response.json();
};

beforeEach(async () => {
  vi.stubEnv("ZENITH_DEMO_MODE", "1");
  vi.stubEnv("ZENITH_DASHBOARD_TELEMETRY_REPLAY", "1");
  for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "ZENITH_SERVERLESS", "VERCEL"])
    vi.stubEnv(name, "");
  vi.stubGlobal("fetch", vi.fn(async () => { throw Error("A local replay must not use the network"); }));
  identity.user = user;
  resetDb({
    workspaces: [workspace("ws-a"), workspace("ws-b")],
    connections: [connection("ws-a"), connection("ws-b")],
    members: [member],
    projects: [project("project-a", "ws-a"), project("project-b", "ws-b")],
    revisions: [revision("rev-a", "project-a"), revision("rev-b", "project-b")],
    environments: [
      environment("sandbox-a", "project-a", "ws-a", "rev-a"),
      environment("staging-a", "project-a", "ws-a", "rev-a", "staging"),
      environment("production-a", "project-a", "ws-a", "rev-a", "production"),
      environment("sandbox-b", "project-b", "ws-b", "rev-b"),
    ],
  });
  await fs.rm(filename, { force: true });
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("redesign dashboard fixture route", () => {
  it("binds current, series, baseline and currentAll to the deployed service and preserves a real zero", async () => {
    await write();
    const data = await read("kind=metrics&service=web&range=15m&revision=rev-a");
    expect(data).toMatchObject({
      source: "local_fixture", environmentId: "sandbox-a", revisionId: "rev-a", range: "15m", serviceId: "web", state: "fresh",
      rows: [{ serviceId: "web", signals: {
        cpu: { state: "fresh", value: 0 }, errors: { state: "fresh", value: 1 },
        latency_p95: { state: "fresh", value: 200, baseline: 40 },
        memory: { state: "missing" },
      } }],
    });
    expect(data.rows[0].signals.latency_p95.points.map((v: { v: number }) => v.v)).toEqual([10, 40, 100, 200]);
    const all = await read();
    expect(all.rows.map((r: { serviceId: string; signals: { cpu: unknown; errors: unknown } }) => [r.serviceId, r.signals.cpu, r.signals.errors])).toMatchObject([
      ["web", { state: "fresh", value: 0 }, { state: "fresh", value: 1 }],
      ["api", { state: "fresh", value: 62 }, { state: "stale", at: expect.any(String) }],
      ["cache", { state: "missing" }, { state: "missing" }],
    ]);
    expect(all.rows[1].signals.errors).not.toHaveProperty("value");
  });

  it("distinguishes stale, known empty, missing source, refused and broken reads in both lanes", async () => {
    expect((await read()).state).toBe("missing");
    await write({ metrics: [], logs: [] });
    expect((await read()).state).toBe("missing");
    expect((await read("kind=logs")).state).toBe("missing");
    await write({ metrics: [metric("web", "cpu", 55, 23 * 60_000)], logs: [log("old", "web", at(23 * 60_000), "historical")] });
    expect(await read()).toMatchObject({ state: "stale" });
    expect(await read("kind=logs")).toMatchObject({ state: "stale" });
    for (const state of ["failed", "forbidden"]) {
      await write({ state });
      expect(await read()).toMatchObject({ state });
      expect(await read("kind=logs&entry=web-1")).toMatchObject({ state, lines: [], entry: null });
    }
    await fs.writeFile(filename, "{");
    expect(await read()).toMatchObject({ state: "failed" });
    await fs.writeFile(filename, "x".repeat(2 * 1024 * 1024 + 1));
    expect(await read()).toMatchObject({ state: "failed" });
  });

  it("is opt-in, never replays in staging or production, and never opens a mismatched scope", async () => {
    await write();
    vi.stubEnv("ZENITH_DASHBOARD_TELEMETRY_REPLAY", "");
    expect(await read()).toMatchObject({ state: "unconfigured", source: null });
    vi.stubEnv("ZENITH_DASHBOARD_TELEMETRY_REPLAY", "1");
    expect(await read("kind=metrics", "staging-a")).toMatchObject({ state: "unconfigured", source: null });
    expect(await read("kind=metrics", "production-a")).toMatchObject({ state: "unconfigured", source: null });
    vi.stubEnv("VERCEL", "1");
    expect(await read()).toMatchObject({ state: "unconfigured" });
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://synthetic.invalid");
    expect(await read()).toMatchObject({ state: "unconfigured" });
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    for (const part of Object.keys(scope)) {
      await write({ scope: { ...scope, [part]: "some-other-id" } });
      expect(await read()).toMatchObject({ state: "missing", source: null });
    }
  });

  it("denies foreign resources and malformed filters before opening telemetry", async () => {
    await write();
    const foreign = await endpoint("sandbox-b", "kind=metrics");
    expect(foreign.status).toBe(404);
    expect((await endpoint("unknown", "kind=metrics")).status).toBe(404);
    expect((await endpoint("sandbox-a", "kind=metrics&service=gone")).status).toBe(404);
    expect((await endpoint("sandbox-a", "kind=metrics&revision=rev-b")).status).toBe(409);
    expect((await endpoint("sandbox-a", "kind=metrics&service=web&service=api")).status).toBe(400);
    expect((await endpoint("sandbox-a", "kind=logs&cursor=../../outside")).status).toBe(400);
    expect((await endpoint("sandbox-a", "kind=logs&since=today")).status).toBe(400);
  });

  it("gives exact redacted log details and stable, disjoint cursor pages across equal timestamps", async () => {
    const logs = [...capture().logs,
      ...Array.from({ length: 120 }, (_, i) => log("page-" + String(i).padStart(3, "0"), "web", at(60_000), "fixture line")),
      log("info", "web", at(2_000), "informational", "info")];
    await write({ logs });
    const first = await read("kind=logs&service=web&level=warn&entry=web-1");
    const second = await read("kind=logs&service=web&level=warn&cursor=" + first.nextCursor);
    expect(first.lines).toHaveLength(100);
    expect(second.lines).toHaveLength(21);
    expect(new Set([...first.lines, ...second.lines].map((line) => line.id)).size).toBe(121);
    expect(JSON.stringify(first)).not.toContain("fixture-canary");
    expect(first.entry).toMatchObject({ id: "web-1", serviceId: "web", message: "token=[REDACTED] never display" });
    expect(await read("kind=logs&service=web&entry=api-1")).toMatchObject({ entry: null });
    expect(await read("kind=logs&entry=log-0")).toMatchObject({ entry: null });
    expect(await read("kind=logs&service=web&cursor=api-1")).toMatchObject({ state: "missing", lines: [] });
  });

  it("previews only fresh threshold crossings and exposes no write or delivery capability", async () => {
    await write();
    const response = await read("kind=metrics&service=web");
    const data = response.rows[0].signals;
    expect(previewThreshold("latency_p95", 150, data.latency_p95)).toBe("would_fire");
    expect(previewThreshold("latency_p95", 200, data.latency_p95)).toBe("would_not_fire");
    expect(previewThreshold("cpu", 101, data.cpu)).toBe("not_evaluated");
    expect(previewThreshold("cpu", 10, { state: "stale", at: at() })).toBe("not_evaluated");
    expect(previewThreshold("errors", 5, { state: "forbidden" })).toBe("not_evaluated");
    expect(Object.keys(handler).filter((key) => ["POST", "PUT", "PATCH", "DELETE"].includes(key))).toEqual([]);
    expect(db().alertRules).toEqual([]);
    expect(db().alertEvents).toEqual([]);
    expect(db().alertOutbox).toEqual([]);
  });
});

const healthHandler = await import("@/app/api/health/[envId]/route");
const healthResponse = (id = scope.environmentId, query = "") => healthHandler.GET(
  new NextRequest("http://localhost/api/health/" + id + "?" + query), { params: Promise.resolve({ envId: id }) },
);
const successful = () => ({
  id: "first-success", projectId: scope.projectId, environmentId: scope.environmentId, revisionId: scope.revisionId,
  status: "succeeded" as const, steps: [], outputs: [], changeSummary: "Local fixture", estCostDeltaUsd: 0,
  actor: { type: "user" as const, id: user.id, name: user.name }, createdAt: at(2_000), endedAt: at(1_000),
});
const unavailable = { state: "unavailable", source: null, generatedBy: null, simulated: false, services: {} };

describe("per-service runtime health", () => {
  it("simulates only the local Sandbox's deployed services and labels their provenance", async () => {
    db().deployments.push(successful());
    const start=Date.now();
    const response = await healthResponse(scope.environmentId, "rev=rev-a");
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toMatchObject({ state: "simulated", source: "local_sandbox", simulated: true,
      environmentId: scope.environmentId, revisionId: scope.revisionId, provider: { id: "sandbox" },
      services: { web: { status: "ok", replicasReady: 1 }, api: { status: "ok" } } });
    expect(body.sampleScope).toEqual({workspaceId:scope.workspaceId,projectId:scope.projectId,connectionId:"conn-"+scope.workspaceId});
    expect(new Date(body.generatedAt).toISOString()).toBe(body.generatedAt);expect(Date.parse(body.generatedAt)).toBeGreaterThanOrEqual(start);expect(Date.parse(body.generatedAt)).toBeLessThanOrEqual(Date.now());
    expect(body.message).toContain("No running service was measured");
  });

  it.each(["aws", "localstack", "kubernetes"] as const)("never reports generated health for %s", async provider => {
    db().deployments.push(successful());
    db().connections[0].provider = provider;
    expect(await (await healthResponse()).json()).toMatchObject({ ...unavailable, provider: { id: provider } });
  });

  it("does not return a dated synthetic reading after withdrawal of the saved target",async()=>{
    db().deployments.push(successful());
    for(const patch of [{revokedAt:at()},{revokedAt:undefined,status:"disconnected" as const}]){
      Object.assign(db().connections[0],patch);const result=await (await healthResponse(scope.environmentId,"rev=rev-a")).json();
      expect(result).toMatchObject(unavailable);expect(result).not.toHaveProperty("sampleScope");expect(result).not.toHaveProperty("generatedAt");
    }
  });

  it("never turns an absent or foreign connection into the Sandbox", async () => {
    db().deployments.push(successful());
    for (const connectionId of ["missing", "conn-ws-b"]) {
      db().environments[0].connectionId = connectionId;
      expect(await (await healthResponse()).json()).toMatchObject({ ...unavailable, provider: { id: "unknown" } });
    }
  });

  it("refuses stale/missing deployments and distinguishes no revision from no reader", async () => {
    expect(await (await healthResponse()).json()).toMatchObject(unavailable);
    db().deployments.push({ ...successful(), revisionId: "old-revision" });
    expect(await (await healthResponse()).json()).toMatchObject(unavailable);
    db().environments[0].deployedRevisionId = undefined;
    expect(await (await healthResponse()).json()).toMatchObject({ ...unavailable, state: "not_deployed", revisionId: null });
  });

  it("checks ID and revision before computing health", async () => {
    db().deployments.push(successful());
    expect((await healthResponse("sandbox-b")).status).toBe(404);
    expect((await healthResponse("missing")).status).toBe(404);
    expect((await healthResponse(scope.environmentId, "rev=old")).status).toBe(409);
    expect((await healthResponse(scope.environmentId, "rev=rev-a&rev=old")).status).toBe(400);
    db().environments[0].deployedRevisionId = "rev-b";
    expect(await (await healthResponse()).json()).toMatchObject(unavailable);
  });

  it("never uses the sandbox fixture or simulator for AWS placement, even on a sandbox connection", async () => {
    await write(); db().deployments.push(successful());
    db().environments[0].target = { provider: "aws", region: "us-east-1", selectedAt: at() };
    expect(await (await healthResponse()).json()).toMatchObject(unavailable);
    expect(await read()).toMatchObject({ state: "unconfigured", source: null });
    delete db().environments[0].target;
    db().revisions[0].manifest = { ...manifest(), version: 2, nodePlacement: { web: { provider: "aws", region: "us-east-1" } } };
    expect(await (await healthResponse()).json()).toMatchObject(unavailable);
    expect(await read()).toMatchObject({ state: "unconfigured", source: null });
  });

  it("explicitly excludes serverless, hosted and Supabase, even when local flags were left on", async () => {
    await write(); db().deployments.push(successful());
    for (const name of ["ZENITH_SERVERLESS", "ZENITH_HOSTED_MODE", "NEXT_PUBLIC_SUPABASE_URL"]) {
      vi.stubEnv(name, "1");
      expect(await (await healthResponse()).json()).toMatchObject(unavailable);
      expect(await read()).toMatchObject({ state: "unconfigured", source: null });
      vi.stubEnv(name, "");
    }
    const { explicitLocalDemo } = await import("@/lib/observability/local-sandbox");
    vi.stubEnv("ZENITH_BETA_PROFILE", "aws-private");
    expect(explicitLocalDemo()).toBe(false);
    vi.stubEnv("ZENITH_BETA_PROFILE", "off");
    vi.stubEnv("NODE_ENV", "production");
    expect(explicitLocalDemo()).toBe(false);
  });
});

const legacyLogs = await import("@/app/api/logs/[envId]/[serviceId]/route");
const logRequest = (envId = scope.environmentId, serviceId = "web", rev = scope.revisionId) =>
  legacyLogs.GET(new NextRequest("http://localhost/api/logs/" + envId + "/" + serviceId + "?rev=" + rev),
    { params: Promise.resolve({ envId, serviceId }) });
describe("legacy log stream", () => {
  it("finishes cleanly without source lines for AWS, Supabase, unowned services and stale revisions", async () => {
    db().deployments.push(successful());
    const assertNoLines = async (response: Response) => {
      expect(response.status).toBe(200); const stream = await response.text();
      expect(stream).toContain("event: unavailable"); expect(stream).toContain("event: done");
      expect(stream).toContain('"source":null'); expect(stream).not.toContain("event: log");
    };
    db().connections[0].provider = "aws";
    await assertNoLines(await logRequest());
    db().connections[0].provider = "sandbox";
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://fixture.invalid");
    await assertNoLines(await logRequest());
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    await assertNoLines(await logRequest(scope.environmentId, "not-deployed"));
    await assertNoLines(await logRequest(scope.environmentId, "web", "old-revision"));
    expect((await logRequest("sandbox-b")).status).toBe(404);
  });

  it("labels the local stream and stops it if the connection switches to AWS", async () => {
    db().deployments.push({ ...successful(), createdAt: at(100_000), endedAt: at(80_000) });
    const response = await logRequest();
    const reader = response.body!.getReader();
    const decoder = new TextDecoder(); let frames = "";
    try {
      while (!frames.includes("event: log")) {
        const next = await reader.read();
        if (next.done) break;
        frames += decoder.decode(next.value);
      }
      expect(frames).toContain('"simulated":true');
      expect(frames).toContain('"revisionId":"rev-a"'); expect(frames).toContain('"serviceId":"web"');
      db().connections[0].provider = "aws";
      let final = "";
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        final += decoder.decode(next.value);
      }
      // Previously enqueued local frames may be buffered; the denial must be terminal.
      expect(final).toContain("The log source or deployed revision changed.");
      expect(final.split("event: error").at(-1)).not.toContain("event: log");
    } finally { await reader.cancel(); }
  });
});
