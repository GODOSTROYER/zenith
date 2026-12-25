/**
 * Runtime logs, health and metrics of a deployed AWS environment through the
 * real routes: membership, scoping, attribution, paging, redaction, and one
 * test per state. Platform store is PGlite; AWS clients and the credential
 * broker are mocks, so nothing here proves IAM or a live account.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { mockClient } from "aws-sdk-client-mock";
import { CloudWatchLogsClient, FilterLogEventsCommand, GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import { CloudWatchClient, GetMetricDataCommand } from "@aws-sdk/client-cloudwatch";
import { DescribeServicesCommand, ECSClient, ListTasksCommand } from "@aws-sdk/client-ecs";
import { DescribeTargetHealthCommand, ElasticLoadBalancingV2Client } from "@aws-sdk/client-elastic-load-balancing-v2";
import type { SessionUser } from "@/lib/auth/session";
import { CredentialDeniedError, type CredentialRequest } from "@/lib/credentials/types";
import { tempDataDir } from "../_support/data-dir";
import { CANARY } from "../observability/_fixtures";
import { ADA, BO, GROUP, MIN, NOW, at, claims, fakeCredentials, filterLogEvents, getLogEvents, seedPlatform, seedProduct, streamsOf, type FakeEvent } from "./_live-signals";

tempDataDir("zenith-live-signals-", { fast: true });
process.env.ZENITH_STORE = "file";
const identity = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => identity.user }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");

const { db, resetDb } = await import("@/lib/db/store");
const { openPlatformDb, repos } = await import("@/lib/controlplane/db");
const { READS_PER_MINUTE, setLiveDepsForTests } = await import("@/lib/observability/live");
const { GET: healthGet } = await import("@/app/api/health/[envId]/route");
const { GET: logsGet } = await import("@/app/api/logs/[envId]/[serviceId]/route");
const { GET: dashboardGet } = await import("@/app/api/environments/[id]/dashboard-observability/route");

const logs = mockClient(CloudWatchLogsClient), ecs = mockClient(ECSClient), elb = mockClient(ElasticLoadBalancingV2Client), cw = mockClient(CloudWatchClient);
let sql: Awaited<ReturnType<typeof openPlatformDb>>;
let requests: CredentialRequest[] = [];
let deny: Error | undefined;
let allow = true;
beforeAll(async () => { sql = await openPlatformDb({ kind: "pglite" }); await seedPlatform(sql, repos); });
afterAll(async () => { setLiveDepsForTests(undefined); vi.unstubAllEnvs(); vi.useRealTimers(); await sql.close(); });
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  for (const m of [logs, ecs, elb, cw]) m.reset();
  requests = []; deny = undefined; allow = true;
  identity.user = ADA;
  resetDb(seedProduct());
  setLiveDepsForTests({ sql, credentials: fakeCredentials(requests, () => deny), authorize: async (cap, scope) => allow ? claims(cap, scope) : undefined });
});

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<Response>;
const call = (handler: unknown, url: string, params: Record<string, string>) =>
  (handler as Handler)(new NextRequest(`http://localhost${url}`), { params: Promise.resolve(params) as Promise<never> });
const dash = async (query: string, id = "env-a") => {
  const res = await call(dashboardGet, `/api/environments/${id}/dashboard-observability?${query}`, { id });
  return { status: res.status, body: await res.json() };
};
const health = async (id = "env-a") => (await call(healthGet, `/api/health/${id}`, { envId: id })).json();
const awsError = (name: string) => Object.assign(new Error(`secret detail ${CANARY.password}`), { name });
const respond = (events: FakeEvent[], jobs: FakeEvent[] = []) => {
  const groups = { [GROUP]: events, "/zenith/zenith-env-a-jobs": jobs };
  logs.on(FilterLogEventsCommand).callsFake(filterLogEvents(groups));
  logs.on(GetLogEventsCommand).callsFake(getLogEvents(streamsOf(groups)));
};
const event = (msAgo: number, message: string, extra: Partial<FakeEvent> = {}): FakeEvent => ({ timestamp: NOW - msAgo, message, ...extra });

describe("runtime logs", () => {
  it("reads this environment's own groups with the observe role and attributes each line", async () => {
    respond([event(5 * MIN, "ERROR upstream failed"), event(75 * MIN, "booting"), event(85 * MIN, "written before this revision")], [event(4 * MIN, "job done")]);
    const { body } = await dash("kind=logs");
    expect(body).toMatchObject({ source: "aws", state: "fresh", nextCursor: null, failed: [] });
    expect(body.lines.map((l: { message: string; serviceId: string; revisionId: string | null; level: string; task: string }) => [l.serviceId, l.message, l.level, l.revisionId, l.task])).toEqual([
      ["svc-api", "booting", "info", null, "0123abcd"], // the rollout was still running: two revisions possible
      ["svc-api", "ERROR upstream failed", "error", "rev-a", "0123abcd"],
      ["svc-jobs", "job done", "info", "rev-a", "0123abcd"],
    ]);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ connectionId: "platform-a", purpose: "observe", grant: { ws: "ws-a", env: "env-a", cap: "logs.read" } });
    const policy = requests[0].sessionPolicy as { Statement: { Action: string[]; Resource: string[] }[] };
    expect(policy.Statement).toHaveLength(1);
    expect(policy.Statement[0].Action).toEqual(["logs:FilterLogEvents", "logs:GetLogEvents"]);
    expect(policy.Statement[0].Resource).toEqual([`arn:aws:logs:us-east-1:123456789012:log-group:${GROUP}:*`, "arn:aws:logs:us-east-1:123456789012:log-group:/zenith/zenith-env-a-jobs:*"]);
  });

  it("pages with a cursor: no line repeats, none is lost, even within one millisecond", async () => {
    const events = Array.from({ length: 337 }, (_, i) => event(MIN + Math.floor(i / 7) * 50, `line ${i}`));
    respond(events);
    const seen: string[] = [];
    let cursor = "", pages = 0;
    do {
      const { body } = await dash(`kind=logs&service=svc-api${cursor && `&cursor=${cursor}`}`);
      expect(body.lines.length).toBeLessThanOrEqual(100);
      const times = body.lines.map((l: { ts: string }) => l.ts);
      expect(times).toEqual([...times].sort());
      seen.push(...body.lines.map((l: { message: string }) => l.message));
      cursor = body.nextCursor ?? "";
    } while (cursor && ++pages < 10);
    expect(new Set(seen).size).toBe(337);
    expect(seen).toHaveLength(337);
  });

  it("keeps the newest lines of a service too busy to drain, and bounds the calls", async () => {
    respond(Array.from({ length: 30_000 }, (_, i) => event(i * 5, `n${i}`)));
    const { body } = await dash("kind=logs&service=svc-api");
    expect(body.lines).toHaveLength(100);
    expect(body.lines.at(-1).message).toBe("n0");
    expect(logs.commandCalls(FilterLogEventsCommand).length).toBeLessThanOrEqual(10);
  });

  it("opens one line by id, and only inside the scope and range", async () => {
    respond([event(5 * MIN, "the one"), event(300 * MIN, "too old")]);
    const { body } = await dash("kind=logs");
    const opened = await dash(`kind=logs&entry=${body.lines[0].id}`);
    expect(opened.body.entry).toMatchObject({ message: "the one", revisionId: "rev-a" });
    expect((await dash(`kind=logs&entry=${NOW - 300 * MIN}.0123456789abcdef`)).body).toMatchObject({ entry: null, state: "missing" });
    expect((await dash("kind=logs&entry=not-an-id")).status).toBe(400);
    expect((await dash("kind=logs&cursor=../../etc")).status).toBe(400);
  });

  it("redacts credentials and never returns a group name, even from hostile text", async () => {
    respond([event(MIN, `connect postgres://app:${CANARY.dbUrlPassword}@db/x token=${CANARY.githubToken}\u001b]8;;https://evil.test\u0007click`), event(2 * MIN, "<img src=x onerror=alert(1)>")]);
    const text = JSON.stringify((await dash("kind=logs")).body);
    for (const secret of [CANARY.dbUrlPassword, CANARY.githubToken, "evil.test", "/zenith/", "\\u001b"]) expect(text).not.toContain(secret);
    expect(text).toContain("<img src=x onerror=alert(1)>"); // plain data; the screen renders it as text
  });

  it("ignores every attempt to name a source in the request", async () => {
    respond([]);
    for (const extra of ["logGroup=/aws/other", "group=x", "region=eu-west-1", "connection=conn-b"]) expect((await dash(`kind=logs&${extra}`)).status).toBe(400);
    expect((await dash("kind=logs&service=svc-other")).status).toBe(404);
    expect(requests).toHaveLength(0);
  });

  it("refuses a recorded group that does not belong to this environment", async () => {
    const { logTargets, ownsLogGroup } = await import("@/lib/observability/live");
    expect(ownsLogGroup("env-a", "/zenith/zenith-env-a-api")).toBe(true);
    for (const group of ["/zenith/zenith-env-b-api", "/zenith/zenith-env-ab-api", "/aws/rds/customer", "/zenith/zenith-env-a-"]) expect(ownsLogGroup("env-a", group)).toBe(false);
    const { expandManifest } = await import("@/lib/resources/expand");
    const env = db().environments[0];
    const graph = expandManifest(db().revisions[0].manifest, { id: env.id, name: env.name, class: env.class, provider: "aws", region: env.region, baseDomain: env.baseDomain });
    const stolen = [{ address: "container_service/api", presence: "present" as const, attributes: {}, native: { logGroupName: "/customer/payments" }, observedAt: at(1), source: "t", simulated: false }];
    expect(logTargets({ environment: env }, { graph, observations: stolen }, ["svc-api"])).toEqual([]);
    // With nothing read back yet, the name is the one Zenith's compiler gives the group.
    expect(logTargets({ environment: env }, { graph, observations: [] }, ["svc-api"])).toEqual([{ serviceId: "svc-api", group: GROUP }]);
  });
});

describe("every state is told apart, and none shows provider text", () => {
  const logState = async () => {
    const { body } = await dash("kind=logs");
    expect(JSON.stringify(body)).not.toContain(CANARY.password);
    expect(body.lines).toEqual([]);
    return [body.state, body.reason.code];
  };
  it("no logs yet", async () => { respond([]); expect(await logState()).toEqual(["missing", "no_data_yet"]); });
  it.each([["AccessDeniedException", "forbidden", "access_refused"], ["ThrottlingException", "failed", "throttled"], ["ResourceNotFoundException", "unconfigured", "source_missing"], ["InternalServerError", "failed", "failed"]])(
    "%s", async (name, state, code) => { logs.on(FilterLogEventsCommand).rejects(awsError(name)); expect(await logState()).toEqual([state, code]); });
  it.each([["connection_revoked", "forbidden", "connection_revoked"], ["connection_not_verified", "forbidden", "connection_revoked"], ["sts_failed", "forbidden", "access_refused"]] as const)(
    "broker says %s", async (reason, state, code) => { deny = new CredentialDeniedError(`x ${CANARY.password}`, { reason }); expect(await logState()).toEqual([state, code]); });
  it("policy says no, before any session opens", async () => { allow = false; expect(await logState()).toEqual(["forbidden", "not_permitted"]); expect(requests).toEqual([]); });
  it("the connection is revoked in the platform store, before any session opens", async () => {
    db().environments[0].connectionId = "conn-gone";
    db().connections.push({ ...db().connections[0], id: "conn-gone" });
    expect(await logState()).toEqual(["forbidden", "connection_revoked"]);
    expect(requests).toEqual([]);
  });
  it("one service refused does not hide the other", async () => {
    logs.on(FilterLogEventsCommand).callsFake((input) => { if (input.logGroupName !== GROUP) throw awsError("AccessDeniedException"); return filterLogEvents({ [GROUP]: [event(MIN, "ok")] })(input); });
    const { body } = await dash("kind=logs");
    expect(body.lines).toHaveLength(1);
    expect(body.failed).toMatchObject([{ serviceId: "svc-jobs", reason: { code: "access_refused" } }]);
  });
  it("shares one read between polls and stops at the per-minute limit", async () => {
    respond([event(MIN, "x")]);
    await Promise.all([dash("kind=logs"), dash("kind=logs"), dash("kind=logs")]);
    expect(requests).toHaveLength(1);
    for (let i = 0; i < READS_PER_MINUTE + 3; i++) await dash(`kind=logs&since=${encodeURIComponent(at((i + 2) * MIN))}`);
    expect(requests.length).toBeLessThanOrEqual(READS_PER_MINUTE);
    expect((await dash(`kind=logs&since=${encodeURIComponent(at(65 * MIN))}`)).body.reason.code).toBe("throttled");
  });
});

describe("health", () => {
  const serving = (over: object = {}) => {
    ecs.on(DescribeServicesCommand).callsFake((input) => ({ services: [{ serviceName: input.services[0], status: "ACTIVE", desiredCount: 2, runningCount: 2, pendingCount: 0, deployments: [], loadBalancers: [], ...over }] }));
    ecs.on(ListTasksCommand).resolves({ taskArns: [] });
  };
  it("reports what ECS answered, never simulated and with no latency it did not measure", async () => {
    serving();
    const body = await health();
    expect(body).toMatchObject({ simulated: false, generatedBy: null, unavailable: null, provider: { id: "aws" }, revisionId: "rev-a" });
    expect(body.services["svc-api"]).toMatchObject({ status: "ok", replicasReady: 2, replicasDesired: 2, reason: expect.stringContaining("2 of 2 tasks running in ECS") });
    expect(body.services["svc-api"].latencyMs).toBeUndefined();
    expect(requests[0]).toMatchObject({ purpose: "observe", grant: { cap: "infrastructure.observe" } });
  });
  it("counts load balancer checks, not just running tasks", async () => {
    serving({ loadBalancers: [{ targetGroupArn: "arn:aws:elasticloadbalancing:us-east-1:123456789012:targetgroup/web-tg/73e2d6bc24d8a067" }] });
    elb.on(DescribeTargetHealthCommand).resolves({ TargetHealthDescriptions: [{ TargetHealth: { State: "unhealthy", Reason: "Target.FailedHealthChecks" } }, { TargetHealth: { State: "healthy" } }] });
    expect((await health()).services["svc-api"]).toMatchObject({ status: "degraded", replicasReady: 1, replicasDesired: 2 });
  });
  it.each([["AccessDeniedException", "access_refused"], ["ThrottlingException", "throttled"]])("%s is a reason, not a status", async (name, code) => {
    ecs.on(DescribeServicesCommand).rejects(awsError(name));
    expect(await health()).toMatchObject({ simulated: false, services: {}, unavailable: { code } });
  });
  it("an unreadable service is unknown beside the readable one", async () => {
    serving();
    ecs.on(DescribeServicesCommand, { services: ["jobs"] }).resolves({ services: [] });
    const body = await health();
    expect(Object.keys(body.services)).toEqual(["svc-api"]);
    expect(body.unknown["svc-jobs"].code).toBe("source_missing");
  });
});

describe("metrics", () => {
  it("shows measured figures, says which have no source, and never fills a gap with zero", async () => {
    const end = Math.floor((NOW - MIN) / MIN) * MIN;
    cw.on(GetMetricDataCommand).callsFake((input) => ({ MetricDataResults: input.MetricDataQueries.map((q: { Id: string; MetricStat: { Metric: { MetricName: string } } }) => {
      const value = ({ CPUUtilization: 40, MemoryUtilization: 50, TargetResponseTime: 0.25, RequestCount: 120, HTTPCode_Target_5XX_Count: 6 } as Record<string, number>)[q.MetricStat.Metric.MetricName];
      return { Id: q.Id, StatusCode: "Complete", Timestamps: [new Date(end - MIN), new Date(end)], Values: [value, 999_999] };
    }) }));
    const { body } = await dash("kind=metrics&range=15m");
    const row = (id: string) => body.rows.find((r: { serviceId: string }) => r.serviceId === id).signals;
    const values = Object.fromEntries(Object.entries(row("svc-api") as Record<string, { state: string; value?: number }>).map(([k, v]) => [k, v.value ?? v.state]));
    expect(body).toMatchObject({ source: "aws", state: "fresh" });
    expect(values).toMatchObject({ cpu: 40, memory: 256, errors: 5, rps: 2, latency_p95: 250 }); // and the bucket still filling is not shown
    expect(row("svc-jobs").rps.state).toBe("unconfigured"); // no load balancer in front of a worker
  });
  it("no datapoints is missing, refused is refused", async () => {
    cw.on(GetMetricDataCommand).resolves({ MetricDataResults: [] });
    expect((await dash("kind=metrics")).body.rows[0].signals.cpu).toEqual({ state: "missing" });
    setLiveDepsForTests({ sql, credentials: fakeCredentials(requests), authorize: async (cap, scope) => claims(cap, scope) });
    cw.on(GetMetricDataCommand).rejects(awsError("AccessDeniedException"));
    expect((await dash("kind=metrics")).body).toMatchObject({ state: "forbidden", reason: { code: "access_refused" } });
  });
});

describe("another workspace", () => {
  it.each([
    ["dashboard logs", (id: string) => call(dashboardGet, `/api/environments/${id}/dashboard-observability?kind=logs`, { id })],
    ["dashboard metrics", (id: string) => call(dashboardGet, `/api/environments/${id}/dashboard-observability?kind=metrics`, { id })],
    ["health", (id: string) => call(healthGet, `/api/health/${id}`, { envId: id })],
    ["log stream", (id: string) => call(logsGet, `/api/logs/${id}/svc-api`, { envId: id, serviceId: "svc-api" })],
  ])("%s: a foreign environment is the same 404 as a missing one, and opens no session", async (_name, read) => {
    respond([event(MIN, "private")]);
    for (const [user, foreign] of [[ADA, "env-b"], [BO, "env-a"]] as const) {
      identity.user = user;
      const [denied, absent] = [await read(foreign), await read("env-nowhere")];
      expect([denied.status, absent.status]).toEqual([404, 404]);
      expect((await denied.text()).replaceAll(foreign, "ID")).toBe((await absent.text()).replaceAll("env-nowhere", "ID"));
    }
    expect(requests).toEqual([]);
    expect(logs.calls()).toHaveLength(0);
  });

  it("an environment pointing at another workspace's connection reads nothing", async () => {
    db().environments[0].connectionId = "conn-b";
    expect((await health()).unavailable.code).toBe("connection_missing");
    expect((await dash("kind=logs")).body.reason.code).toBe("connection_missing");
    expect(requests).toEqual([]);
  });
});

describe("the log stream", () => {
  const read = async (after?: number, stop = "event: log") => {
    const res = await call(logsGet, `/api/logs/env-a/svc-api${after === undefined ? "" : `?after=${after}`}`, { envId: "env-a", serviceId: "svc-api" });
    const reader = res.body!.getReader(), dec = new TextDecoder(); let text = "";
    for (let i = 0; i < 6 && !text.includes(stop); i++) { const { value, done } = await reader.read(); if (done) break; text += dec.decode(value, { stream: true }); }
    void reader.cancel();
    return text;
  };
  it("sends real lines, not marked simulated, and resumes after the last one", async () => {
    respond([event(3 * MIN, "first"), event(2 * MIN, "second")]);
    const text = await read(undefined, "second");
    expect(text).toContain('"simulated":false');
    expect(text.indexOf("first")).toBeLessThan(text.indexOf("second"));
    const firstId = Number(/id: (\d+)/.exec(text)![1]);
    const again = await read(firstId, "second");
    expect(again).toContain("second");
    expect(again).not.toContain("first");
  });
  it("says why when there is nothing real to send", async () => {
    logs.on(FilterLogEventsCommand).rejects(awsError("AccessDeniedException"));
    const text = await read(undefined, "unavailable");
    expect(text).toContain("event: unavailable");
    expect(text).toContain("access_refused");
    expect(text).not.toContain("event: log");
  });
});
