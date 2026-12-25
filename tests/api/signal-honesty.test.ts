/**
 * Generated logs and health belong to the Sandbox only. Every other recorded
 * provider, and an environment whose connection is missing, gets a typed reason
 * and no line, status, latency or replica count.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AlertRule, CloudConnection, Environment, Project } from "@/lib/domain/types";
import { tempDataDir } from "../_support/data-dir";
import * as fixtures from "../alerts/_fixtures";

tempDataDir("zenith-signal-honesty-");
vi.stubEnv("ZENITH_DEMO", "1");

const { db, resetDb } = await import("@/lib/db/store");
const { GET: healthGet } = await import("@/app/api/health/[envId]/route");
const { GET: logsGet } = await import("@/app/api/logs/[envId]/[serviceId]/route");
const logsim = await import("@/lib/logsim");
const { evaluateRule } = await import("@/lib/alerts");

afterAll(() => vi.unstubAllEnvs());

type Handler = (req: NextRequest, ctx: { params: Promise<never> }) => Promise<Response>;
const call = (handler: unknown, url: string, params: Record<string, string>) =>
  (handler as Handler)(new NextRequest(`http://localhost${url}`), { params: Promise.resolve(params) as Promise<never> });

const REAL = ["aws", "gcp", "azure", "oci", "kubernetes", "localstack", "zenith", "something-new"] as const;

function seed(provider: string | null, chaos?: string) {
  const data = fixtures.seedData(chaos);
  resetDb({ ...data, connections: provider ? [{ ...fixtures.sandboxConnection(), provider } as CloudConnection] : [] });
  return { env: db().environments[0] as Environment, project: db().projects[0] as Project };
}

async function readStream(res: Response): Promise<string> {
  const reader = res.body!.getReader(); const dec = new TextDecoder(); let text = "";
  const until = Date.now() + 4000;
  while (Date.now() < until && !text.includes("event: done") && !text.includes("event: log")) {
    const { value, done } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
  }
  void reader.cancel();
  return text;
}

const rule = (kind: AlertRule["kind"]): AlertRule =>
  ({ id: "r", projectId: "p1", environmentId: "env1", kind, enabled: true, threshold: 1, createdBy: fixtures.ACTOR, createdAt: fixtures.ago(1) });

describe.each([...REAL, null])("provider %s", (provider) => {
  beforeEach(() => void seed(provider, "degrade"));

  it("serves no generated health and says why", async () => {
    const res = await call(healthGet, "/api/health/env1", { envId: "env1" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ simulated: false, services: {}, generatedBy: null });
    expect(body.unavailable).toMatchObject({ code: provider ? expect.any(String) : "connection_missing", message: expect.stringMatching(/not available/) });
    expect(body.unavailable.fix).toBeTruthy();
  });

  it("streams a reason and no generated line", async () => {
    const text = await readStream(await call(logsGet, "/api/logs/env1/svc-api", { envId: "env1", serviceId: "svc-api" }));
    expect(text).toContain("event: unavailable");
    // AWS has a real source, so a reason that can pass is retried on the open stream; the rest end it.
    if (provider === "aws") expect(text).toContain('"retryable":true');
    else expect(text).toContain("event: done");
    expect(text).not.toContain("event: log");
  });

  it("stops the generator itself, so no other caller can surface it", () => {
    expect(logsim.getServiceLogs("env1", "svc-api")).toEqual([]);
    expect(logsim.environmentHealth("env1")).toEqual({});
    expect(logsim.healthHistory("env1", "svc-api", fixtures.NOW)).toEqual([]);
    expect(() => logsim.health("env1", "svc-api")).toThrow(/Sandbox/);
  });

  it("never lets a health rule fire on, or clear with, generated health", () => {
    for (const kind of ["health_degraded", "replicas_below"] as const) {
      const c = evaluateRule(rule(kind));
      expect(c).toMatchObject({ firing: false, simulated: false });
      expect(`${c.summary} ${c.detail}`).toMatch(/not checked.*not an all-clear/i);
    }
  });
});

describe("the Sandbox", () => {
  beforeEach(() => void seed("sandbox"));
  it("still answers, labelled simulated", async () => {
    const body = await (await call(healthGet, "/api/health/env1", { envId: "env1" })).json();
    expect(body).toMatchObject({ simulated: true, unavailable: null, provider: { id: "sandbox" } });
    expect(Object.keys(body.services)).toEqual(["svc-api"]);
    const text = await readStream(await call(logsGet, "/api/logs/env1/svc-api", { envId: "env1", serviceId: "svc-api" }));
    expect(text).toContain("event: log");
    expect(text).toContain('"simulated":true');
  });
});
