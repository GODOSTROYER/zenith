/**
 * Copied build output needs the same `logs.read` decision as live logs, wherever journal lines are returned.
 * Real routes and the real agent tool over the file journal; the decision itself is a double here, and
 * `tests/platform/build-log-collection.test.ts` asks the real policy.
 */
import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { SessionUser } from "@/lib/auth/session";
import type { Principal } from "@/lib/controlplane/types";
import type { DeploymentEvent } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";
import { ADA, MIN, PROJECT, UUID, at, claims, fakeCredentials, seedLaunch, seedPlatform, seedProduct } from "./_live-signals";

tempDataDir("zenith-build-log-access-", { fast: true });
process.env.ZENITH_STORE = "file";
process.env.ZENITH_AGENT_CONTROL = "1";
process.env.ZENITH_AGENT_ORIGIN = "http://localhost:3400";
delete process.env.VERCEL;
const identity = vi.hoisted(() => ({ user: null as SessionUser | null }));
vi.mock("@/lib/supabase/route", () => ({ sessionUserFromRequest: async () => identity.user }));
vi.mock("@/lib/waitlist/enforcement", () => ({ requireProductRequestAccess: async () => undefined }));
vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");

const store = await import("@/lib/db/store");
const { openPlatformDb, repos } = await import("@/lib/controlplane/db");
const { setLiveDepsForTests, Refusal } = await import("@/lib/observability/live");
const { resetBuildLogsForTests } = await import("@/lib/observability/build-logs");
const { GET: journalGet } = await import("@/app/api/deployments/[id]/logs/route");
const { GET: eventsGet } = await import("@/app/api/deployments/[id]/events/route");
const { Journal, SqliteAgentJournal } = await import("@/lib/agent-access/control/journal");
const { invoke } = await import("@/lib/agent-access/control/runtime");

const OUTPUT = "npm ERR! copied build output", ENDED = "The build failed.", NOTE = "Zenith wrote this note.";
const src = (rows: number, phase: "head" | "done") => ({ build: `${PROJECT}:${UUID}`, service: "container_service/api", at: 1, skip: 0, mask: 0, rows, bytes: 9, phase });
const base = { deploymentId: "dep-a", ts: at(75 * MIN) };
let sql: Awaited<ReturnType<typeof openPlatformDb>>;
let decide: (cap: string, principal: Principal) => boolean | Promise<boolean>;
let asked: { cap: string; env: string; principal: Principal }[] = [];
const deps = () => ({ sql, credentials: fakeCredentials([]), authorize: async (cap: string, scope: Parameters<typeof claims>[1], principal: Principal) => {
  asked.push({ cap, env: scope.environmentId, principal });
  return await decide(cap, principal) ? claims(cap, scope) : undefined;
} });

beforeAll(async () => {
  sql = await openPlatformDb({ kind: "pglite" }); await seedPlatform(sql, repos);
  (globalThis as { __zenithAgentJournal?: unknown }).__zenithAgentJournal = new SqliteAgentJournal(new Journal(":memory:"));
});
afterAll(async () => { setLiveDepsForTests(undefined); vi.unstubAllEnvs(); await sql.close(); });
beforeEach(async () => {
  resetBuildLogsForTests(); asked = []; decide = () => false; identity.user = ADA;
  store.resetDb(seedProduct());
  await seedLaunch(sql);
  setLiveDepsForTests(deps());
  store.db().deployments[0].steps = [{ id: "step-build", seq: 0, title: "Build artifacts", phase: "release", targetId: "", status: "failed" }];
  store.db().deployments[0].status = "failed";
  ([
    { ...base, seq: 0, type: "status", status: "running" },
    { ...base, seq: 1, type: "log", stepId: "step-build", stream: "info", line: NOTE },
    { ...base, seq: 2, type: "log", stepId: "step-build", stream: "provider", line: OUTPUT, src: src(1, "head") },
    { ...base, seq: 3, type: "log", stepId: "step-build", stream: "info", line: ENDED, src: src(1, "done") },
    { ...base, seq: 4, type: "step", stepId: "step-build", status: "failed" },
  ] as unknown as DeploymentEvent[]).forEach(store.appendEvent);
});

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<Response>;
const params = { params: Promise.resolve({ id: "dep-a" }) as Promise<never> };
const page = async (query = "?view=build") => (await (journalGet as unknown as Handler)(new NextRequest(`http://localhost/api/deployments/dep-a/logs${query}`), params)).json();
/** Reads the live stream until `until` shows up, or for `ms`. */
async function streamed(until: string, ms = 4000): Promise<string> {
  const abort = new AbortController(), stop = setTimeout(() => abort.abort(), ms);
  const res = await (eventsGet as unknown as Handler)(new NextRequest("http://localhost/api/deployments/dep-a/events", { signal: abort.signal }), params);
  const reader = res.body!.getReader();
  let text = "";
  try { while (!text.includes(until)) { const { done, value } = await reader.read(); if (done) break; text += new TextDecoder().decode(value); } } catch { /* aborted */ }
  clearTimeout(stop); abort.abort(); await reader.cancel().catch(() => undefined);
  return text;
}
const AGENT = { subject: ADA.id, integrationId: "int-ada-0001", workspaceId: "ws-a", projectIds: ["p-a"], scopes: ["read", "logs"], expiresAt: "2099-01-01T00:00:00.000Z" };
const tool = (name: string, args: Record<string, unknown> = {}) => invoke(name, { deploymentId: "dep-a", ...(["zenith_get_logs", "zenith_incident_bundle"].includes(name) ? { target: { workspaceId: "ws-a", projectId: "p-a", environmentId: "env-a" } } : {}), ...args }, AGENT, { workspaceId: "ws-a" }, async () => AGENT, "http://localhost:3400");

describe("a person who may see the deployment but not its logs", () => {
  it.each(["?view=build", "?view=deployment", "?view=build&before=4"])("the journal route %s keeps the steps and Zenith's notes and says why output is missing", async (query) => {
    const body = await page(query);
    expect(body).toMatchObject({ runStatus: "failed", buildStep: "failed", providerOutput: "unavailable", providerReason: { code: "not_permitted" } });
    expect(body.providerReason.message).toMatch(/access to logs/i);
    expect(body.lines.map((l: { line: string }) => l.line)).toEqual([NOTE]);
    expect(asked.every((a) => a.cap === "logs.read" && a.env === "env-a" && a.principal.id === ADA.id)).toBe(true);
    expect(asked.length).toBeGreaterThan(0);
  });
  it("the event stream sends steps and a typed reason, never the output", async () => {
    const text = await streamed("event: step");
    expect(text).toContain(NOTE);
    expect(text).toMatch(/event: build-output\ndata: .*"code":"not_permitted"/);
    expect(text).not.toContain(OUTPUT);
    expect(text).not.toContain(ENDED);
  });
  it("an agent with the logs scope gets the same decision, made for the agent", async () => {
    const out = await tool("zenith_get_logs") as { events: { line: string }[]; buildOutput?: unknown };
    expect(out.events.map((e) => e.line)).toEqual([NOTE]);
    expect(out.buildOutput).toMatchObject({ state: "unavailable", reason: { code: "not_permitted" } });
    expect(asked.filter((a) => a.principal.kind === "integration")).toEqual([{ cap: "logs.read", env: "env-a", principal: expect.objectContaining({ kind: "integration", id: AGENT.integrationId, onBehalfOf: ADA.id }) }]);
  });
});

describe("a person who may read logs", () => {
  beforeEach(() => { decide = () => true; });
  it("sees the output on every path, without Zenith's copying records", async () => {
    const body = await page();
    expect(body).toMatchObject({ providerOutput: "collected", providerReason: null });
    expect(body.lines.map((l: { line: string }) => l.line)).toEqual([NOTE, OUTPUT, ENDED]);
    const text = await streamed("event: step");
    expect(text).toContain(OUTPUT);
    expect(text).not.toContain("build-output");
    const agent = await tool("zenith_get_logs") as { events: { line: string }[]; buildOutput?: unknown };
    expect(agent.events.map((e) => e.line)).toEqual([NOTE, OUTPUT, ENDED]);
    expect(agent.buildOutput).toBeUndefined();
    for (const answer of [JSON.stringify(body), text, JSON.stringify(agent)]) expect(answer).not.toMatch(/"src"|"skip"/);
  });
  it("loses it with the next read once the policy changes, though collection had finished", async () => {
    expect((await page()).lines).toHaveLength(3);
    decide = () => false;
    expect(await page()).toMatchObject({ providerOutput: "unavailable", providerReason: { code: "not_permitted" }, lines: [{ line: NOTE }] });
  });
});

describe("no decision", () => {
  it.each([
    ["the policy engine fails", () => { decide = () => { throw new Error("secret detail"); }; }, "unavailable", "failed"],
    ["there is no platform store", () => setLiveDepsForTests({ ...deps(), authorize: async () => { throw new Refusal("platform_unavailable"); } }), "not-collected", undefined],
  ] as const)("withholds the output when %s", async (_, set, state, code) => {
    set();
    const body = await page();
    expect(body.providerOutput).toBe(state);
    expect(body.providerReason?.code).toBe(code);
    expect(body.lines.map((l: { line: string }) => l.line)).toEqual([NOTE]);
    const text = await streamed("event: step"), agent = JSON.stringify(await tool("zenith_get_logs"));
    for (const answer of [JSON.stringify(body), text, agent]) { expect(answer).not.toContain(OUTPUT); expect(answer).not.toContain("secret detail"); }
  });
});

describe("everything else that reads the journal", () => {
  it("agent event and incident tools return no log line of any kind", async () => {
    decide = () => true;
    for (const name of ["zenith_get_events", "zenith_incident_bundle", "zenith_get_deployment"]) {
      const out = JSON.stringify(await tool(name));
      expect(out).not.toContain(OUTPUT);
      expect(out).not.toContain(NOTE);
    }
  });
  // A new reader has to be added here, with its own test above or a reason why it returns no log line to anyone.
  it("no other module reads the journal", () => {
    const found: string[] = [];
    const walk = (dir: string) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) walk(file);
      else if (/\.tsx?$/.test(e.name) && /\breadEvents(Async)?\b|deployment_events|events\.jsonl/.test(fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, ""))) found.push(path.relative("src", file));
    } };
    walk("src");
    expect(found.filter((f) => !f.startsWith("lib/db/") && !f.startsWith("lib/providers/kubernetes/")).sort()).toEqual([
      "app/api/deployments/[id]/events/route.ts",
      "lib/agent-access/control/runtime.ts",
      "lib/agent-access/zenith-reader.ts", // drops log rows
      "lib/bridge/projection.ts", // next sequence number only
      "lib/engine/engine.ts", // resumes a local run
      "lib/execution/product-port.ts", // next sequence number only
      "lib/ops/recovery/backup.ts", // operator backup of the whole store
      "lib/sensitivedata/inventory.ts", // names the table
      "lib/server/deployment-log-journal.ts",
    ]);
  });
});
