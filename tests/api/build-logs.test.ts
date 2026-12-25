/**
 * CodeBuild output in the deployment journal, through the real routes and the
 * file journal. Platform store is PGlite; CloudWatch and the credential broker
 * are mocks, so nothing here proves IAM or a live build.
 */
import fs from "node:fs";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { mockClient } from "aws-sdk-client-mock";
import { CloudWatchLogsClient, GetLogEventsCommand } from "@aws-sdk/client-cloudwatch-logs";
import type { SessionUser } from "@/lib/auth/session";
import { CredentialDeniedError, type CredentialRequest } from "@/lib/credentials/types";
import { tempDataDir } from "../_support/data-dir";
import { ADA, BO, MIN, NOW, PROJECT, UUID, at, claims, fakeCredentials, getLogEvents, seedLaunch, seedPlatform, seedProduct, type FakeEvent } from "./_live-signals";

tempDataDir("zenith-build-logs-", { fast: true });
process.env.ZENITH_STORE = "file";
const identity = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => identity.user }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");

const store = await import("@/lib/db/store");
const { openPlatformDb, repos } = await import("@/lib/controlplane/db");
const { setLiveDepsForTests } = await import("@/lib/observability/live");
const { BUILD_HEAD_LINES, BUILD_TAIL_LINES, collectBuildLogs, resetBuildLogsForTests } = await import("@/lib/observability/build-logs");
const { GET: journalGet } = await import("@/app/api/deployments/[id]/logs/route");
const { GET: eventsGet } = await import("@/app/api/deployments/[id]/events/route");

const logs = mockClient(CloudWatchLogsClient);
const STREAM = `/aws/codebuild/${PROJECT} ${UUID}`;
const START = NOW - 80 * MIN;
let sql: Awaited<ReturnType<typeof openPlatformDb>>;
let requests: CredentialRequest[] = [];
let deny: Error | undefined;
let allow = true;
const deps = () => ({ sql, credentials: fakeCredentials(requests, () => deny), authorize: async (cap: string, scope: Parameters<typeof claims>[1]) => allow ? claims(cap, scope) : undefined, now: () => Date.now() });

beforeAll(async () => { sql = await openPlatformDb({ kind: "pglite" }); await seedPlatform(sql, repos); });
afterAll(async () => { setLiveDepsForTests(undefined); vi.unstubAllEnvs(); vi.useRealTimers(); await sql.close(); });
beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  logs.reset(); resetBuildLogsForTests();
  requests = []; deny = undefined; allow = true;
  identity.user = ADA;
  store.resetDb(seedProduct());
  await sql.query("set session_replication_role = replica");
  await sql.query("delete from platform.build_launches");
  await sql.query("set session_replication_role = origin");
  setLiveDepsForTests(deps());
});

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<Response>;
const get = async (id = "dep-a", query = "?view=build") => {
  const res = await (journalGet as unknown as Handler)(new NextRequest(`http://localhost/api/deployments/${id}/logs${query}`), { params: Promise.resolve({ id }) as Promise<never> });
  return { status: res.status, body: await res.json() };
};
const lines = (n: number, from = 0): FakeEvent[] => Array.from({ length: n }, (_, i) => ({ timestamp: START + Math.floor((from + i) / 3), message: `line ${from + i}\n` }));
const stream = (events: FakeEvent[], pageSize?: number) => logs.on(GetLogEventsCommand).callsFake(getLogEvents({ [STREAM]: events }, pageSize));
const recorded = (id = "dep-a") => store.readEvents(id).flatMap((e) => e.type === "log" ? [e] : []);
const provider = () => recorded().filter((e) => e.stream === "provider").map((e) => e.line);
const scope = () => { const d = store.q.deployment("dep-a")!, env = store.q.environment("env-a")!;
  return { workspaceId: "ws-a", principal: { kind: "user" as const, id: ADA.id, name: ADA.name }, environment: { id: env.id, projectId: env.projectId, connectionId: env.connectionId }, deployment: { id: d.id, operationId: d.operationId, endedAt: d.endedAt } }; };
const pass = () => collectBuildLogs(deps(), scope());

describe("a finished build", () => {
  it("is copied once, in order, from the stream of the recorded build, with the observe role on that stream alone", async () => {
    await seedLaunch(sql);
    stream(lines(7), 3);
    const { status, body } = await get();
    expect(status).toBe(200);
    expect(body).toMatchObject({ providerOutput: "collected", providerReason: null, limited: false, older: null });
    expect(body.lines.map((l: { line: string; stream: string; service?: string }) => [l.line, l.stream, l.service])).toEqual([
      ...Array.from({ length: 7 }, (_, i) => [`line ${i}`, "provider", "api"]), ["The build failed.", "info", "api"]]);
    expect(body.lines[0].ts).toBe(new Date(START).toISOString());
    expect(JSON.stringify(body)).not.toMatch(/"src"|codebuild/);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ connectionId: "platform-a", purpose: "observe", grant: { ws: "ws-a", env: "env-a", cap: "logs.read" },
      sessionPolicy: { Statement: [{ Action: ["logs:GetLogEvents"], Resource: [`arn:aws:logs:us-east-1:123456789012:log-group:/aws/codebuild/${PROJECT}:log-stream:${UUID}`] }] } });

    // Done is recorded in the journal, so neither another viewer nor another process reads it again.
    resetBuildLogsForTests();
    const calls = logs.calls().length;
    expect((await get()).body).toMatchObject({ providerOutput: "collected" });
    expect(logs.calls()).toHaveLength(calls);
    expect(recorded()).toHaveLength(8);
  });

  it("keeps the first lines and the last lines of a long one, and says what it left out", async () => {
    await seedLaunch(sql);
    stream(lines(5000));
    expect(await pass()).toEqual({ state: "collected" });
    const all = recorded(), out = provider();
    expect(out).toHaveLength(BUILD_HEAD_LINES + BUILD_TAIL_LINES);
    expect(out[BUILD_HEAD_LINES - 1]).toBe(`line ${BUILD_HEAD_LINES - 1}`);
    expect(out[BUILD_HEAD_LINES]).toBe(`line ${5000 - BUILD_TAIL_LINES}`);
    expect(out.at(-1)).toBe("line 4999");
    expect(all[BUILD_HEAD_LINES].line).toMatch(/left out some lines/);
    expect(all.at(-1)!.line).toBe("The build failed.");
    const { body } = await get();
    expect(body.lines).toHaveLength(100);
    const older = await get("dep-a", `?view=build&before=${body.older}`);
    expect(older.body.lines.at(-1).seq).toBe(body.lines[0].seq - 1);
  });

  it("keeps the end of a build that prints very long lines", async () => {
    await seedLaunch(sql);
    stream(lines(1500).map((e) => ({ ...e, message: `${e.message.trim()} ${"é".repeat(3000)}\n` })));
    expect(await pass()).toEqual({ state: "collected" });
    const out = provider(), head = out.findIndex((l) => l.startsWith(`line ${1500 - BUILD_TAIL_LINES} `));
    expect(head).toBeGreaterThan(100);
    expect(Buffer.byteLength(out.slice(0, head).join(""))).toBeLessThan(256 * 1024 + 2048);
    expect(out.slice(head).map((l) => l.split(" ")[1])).toEqual(Array.from({ length: BUILD_TAIL_LINES }, (_, i) => String(1500 - BUILD_TAIL_LINES + i)));
  });

  it("does not show key lines at the start of the last lines when the key began before what it can read", async () => {
    await seedLaunch(sql);
    // One read of the end returns a bounded amount; the key began before that and runs into the last lines.
    const serve = getLogEvents({ [STREAM]: [...lines(3000), { timestamp: START + 1000, message: "-----BEGIN RSA PRIVATE KEY-----\n" }, ...Array.from({ length: 150 }, (_, i) => ({ timestamp: START + 1001 + i, message: `CANARY${i}\n` })), { timestamp: START + 1200, message: "-----END RSA PRIVATE KEY-----\n" }, { timestamp: START + 1201, message: "after\n" }] });
    logs.on(GetLogEventsCommand).callsFake((input) => serve(input.startFromHead ? input : { ...input, limit: 100 }));
    expect(await pass()).toEqual({ state: "collected" });
    expect(provider().join("\n")).not.toContain("CANARY");
    expect(provider().at(-1)).toBe("after");
  });

  it("claims no gap where there is none", async () => {
    await seedLaunch(sql);
    stream(lines(BUILD_HEAD_LINES + 50));
    expect(await pass()).toEqual({ state: "collected" });
    expect(provider()).toEqual(lines(BUILD_HEAD_LINES + 50).map((e) => e.message.trim()));
    expect(recorded().some((e) => /left out/.test(e.line))).toBe(false);
  });

  it("masks a credential cut between two events and shows markup as the text it is", async () => {
    await seedLaunch(sql);
    const secret = "ghp_" + "aB3dE5fG7hJ9kL1mN2pQ4rS6tU8vW0xY1z2A";
    stream([{ timestamp: START, message: `git clone https://x:${secret.slice(0, 15)}` }, { timestamp: START + 1, message: `${secret.slice(15)}@example.test/r\n<a href="https://evil.test">x</a>\u001b[2J\n` }], 1);
    const { body } = await get();
    const text = JSON.stringify(body);
    expect(text).not.toContain(secret.slice(4, 15));
    expect(text).not.toContain(secret.slice(15));
    expect(body.lines[1].line).toBe('<a href="https://evil.test">x</a>');
  });
});

describe("restarts", () => {
  it("a collector that dies after any line is carried on without a repeat or a gap", async () => {
    await seedLaunch(sql);
    const whole = [...lines(20), { timestamp: START + 6, message: "split " }, { timestamp: START + 7, message: "line\n" }];
    const want = [...lines(20).map((e) => e.message.trim()), "split line"];
    for (const kept of [0, 1, 2, 3, 4, 10, 20, 21]) {
      store.resetDb(seedProduct());
      stream(whole, 4);
      const append = fs.appendFileSync;
      let left = kept;
      // The process stops between two journal writes.
      const spy = vi.spyOn(fs, "appendFileSync").mockImplementation((...args) => { if (left-- <= 0) throw new Error("killed"); append(...args); });
      expect((await pass()).state).toBe("unavailable");
      spy.mockRestore();
      expect(provider()).toHaveLength(kept);
      expect(await pass()).toEqual({ state: "collected" });
      expect(provider()).toEqual(want);
      expect(recorded().map((e) => e.seq)).toEqual(recorded().map((_, i) => i));
    }
  });

  it("two collectors at once record each line once", async () => {
    await seedLaunch(sql);
    stream(lines(450), 50);
    await Promise.all([pass(), pass(), pass()]);
    await pass();
    expect(provider()).toEqual(lines(450).map((e) => e.message.trim()));
    expect(recorded().filter((e) => e.stream === "info")).toHaveLength(1);
  });

  it("follows a running build, holding back an unfinished line", async () => {
    await seedLaunch(sql, { phase: "accepted" });
    stream([...lines(3), { timestamp: START + 9, message: "half" }]);
    store.db().deployments[0].endedAt = undefined;
    expect(await pass()).toEqual({ state: "collecting" });
    expect(provider()).toEqual(["line 0", "line 1", "line 2"]);
    stream([...lines(3), { timestamp: START + 9, message: "half" }, { timestamp: START + 9, message: " done\nmore\n" }]);
    expect(await pass()).toEqual({ state: "collecting" });
    expect(provider().slice(3)).toEqual(["half done", "more"]);
    // Ended a moment ago: CloudWatch may still be catching up.
    await seedLaunch(sql, { status: "SUCCEEDED", finishedAt: at(5000) });
    expect(await pass()).toEqual({ state: "collecting" });
    vi.setSystemTime(NOW + 60_000);
    expect(await pass()).toEqual({ state: "collected" });
    expect(recorded().at(-1)!.line).toBe("The build succeeded.");
  });
});

describe("every state is told apart, and none shows provider text", () => {
  const error = (name: string) => Object.assign(new Error("arn:aws:iam::999999999999:role/secret"), { name });
  it.each([
    ["AccessDeniedException", "access_refused"], ["ThrottlingException", "throttled"], ["ResourceNotFoundException", "source_missing"], ["InternalFailure", "failed"],
  ])("%s", async (name, code) => {
    await seedLaunch(sql);
    logs.on(GetLogEventsCommand).rejects(error(name));
    const { body } = await get();
    expect(body).toMatchObject({ providerOutput: "unavailable", providerReason: { code }, lines: [] });
    expect(JSON.stringify(body)).not.toContain("999999999999");
  });
  it("a revoked connection, a policy refusal and another account", async () => {
    await seedLaunch(sql);
    deny = new CredentialDeniedError("secret detail", { reason: "connection_revoked" });
    expect((await pass()).reason?.code).toBe("connection_revoked");
    deny = undefined; allow = false;
    expect((await pass()).reason?.code).toBe("not_permitted");
    allow = true;
    await seedLaunch(sql, { accountId: "210987654321" });
    expect((await pass()).reason?.code).toBe("source_missing");
    expect(logs.calls()).toHaveLength(0);
  });
  it("a build that has written nothing yet, one with no recorded id, and a deployment that built nothing", async () => {
    expect((await get()).body).toMatchObject({ providerOutput: "not-collected", providerReason: null });
    store.db().deployments[0].endedAt = undefined;
    await seedLaunch(sql, { phase: "accepted" });
    logs.on(GetLogEventsCommand).rejects(error("ResourceNotFoundException"));
    expect(await pass()).toMatchObject({ state: "collecting", reason: { code: "no_data_yet" } });
    await seedLaunch(sql, { phase: "dispatched" });
    expect(await pass()).toMatchObject({ state: "collecting", reason: { code: "no_data_yet" } });
    store.db().deployments[0].endedAt = at(70 * MIN);
    expect(await pass()).toMatchObject({ state: "unavailable", reason: { code: "not_recorded" } });
  });
  it("keeps the lines it has when a later read fails", async () => {
    await seedLaunch(sql, { phase: "accepted" });
    stream(lines(3));
    await pass();
    logs.on(GetLogEventsCommand).rejects(error("ThrottlingException"));
    const { body } = await get();
    expect(body).toMatchObject({ providerOutput: "unavailable", providerReason: { code: "throttled" } });
    expect(body.lines).toHaveLength(3);
  });
});

describe("another workspace", () => {
  it("cannot read or start collection of this build's log on either route", async () => {
    await seedLaunch(sql);
    stream(lines(3));
    identity.user = BO;
    expect((await get()).status).toBe(404);
    const res = await (eventsGet as unknown as Handler)(new NextRequest("http://localhost/api/deployments/dep-a/events"), { params: Promise.resolve({ id: "dep-a" }) as Promise<never> });
    expect(res.status).toBe(404);
    expect(logs.calls()).toHaveLength(0);
    expect(recorded()).toHaveLength(0);
  });
  it("a deployment naming another workspace's operation finds no build", async () => {
    await seedLaunch(sql, { side: "b" });
    store.db().deployments[0].operationId = "op-b";
    expect((await get()).body).toMatchObject({ providerOutput: "not-collected", lines: [] });
    expect(logs.calls()).toHaveLength(0);
  });
});

describe("requests", () => {
  it.each(["?view=build&before=-1", "?view=build&before=x", "?before=1&before=2", "?view=other"])("refuses %s", async (query) => {
    expect((await get("dep-a", query)).status).toBe(400);
  });
  it("a service whose build starts after another's was collected is still collected", async () => {
    store.db().deployments[0].endedAt = undefined;
    const second = "99999999-2222-4333-8444-555555555555";
    logs.on(GetLogEventsCommand).callsFake(getLogEvents({ [STREAM]: lines(2), [`/aws/codebuild/${PROJECT} ${second}`]: lines(1, 50) }));
    await seedLaunch(sql);
    expect((await get()).body.lines).toHaveLength(3);
    await seedLaunch(sql, { service: "jobs", uuid: second });
    vi.setSystemTime(NOW + 10_000);
    expect((await get()).body.lines.map((l: { line: string }) => l.line)).toContain("line 50");
  });
  it("one pass serves everyone looking within a few seconds", async () => {
    await seedLaunch(sql, { phase: "accepted" });
    stream(lines(3));
    await Promise.all([get(), get(), get()]);
    await get();
    expect(requests).toHaveLength(1);
  });
});
