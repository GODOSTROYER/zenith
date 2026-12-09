import { describe, expect, it } from "vitest";
import { parseLogLevel, toLogLevel, withLogLevel } from "@/lib/observability/log-level";
import { inferSeverity } from "@/lib/observability/normalize";
import { tempDataDir } from "../_support/data-dir";

tempDataDir("zenith-log-level-");
const { getServiceLogs } = await import("@/lib/logsim");

describe("parseLogLevel", () => {
  it("reads JSON level/severity, strings and pino numbers", () => {
    expect(parseLogLevel('{"level":"warn","msg":"x"}')).toEqual({ level: "warn", levelSource: "parsed" });
    expect(parseLogLevel('{"severity":"ERROR"}').level).toBe("error");
    expect(parseLogLevel('{"level":50,"msg":"x"}').level).toBe("error");
    expect(parseLogLevel('{"level":30}').level).toBe("info");
    expect(parseLogLevel('{"level":"trace"}').level).toBe("debug");
    expect(parseLogLevel('{"level":"fatal"}').level).toBe("error");
  });
  it("reads logfmt level= and uppercase prefixes", () => {
    expect(parseLogLevel("ts=1 level=info msg=hi").level).toBe("info");
    expect(parseLogLevel("2026-01-01T00:00:00Z ERROR req=1 boom").level).toBe("error");
    expect(parseLogLevel("[WARN] disk 91%").level).toBe("warn");
    expect(parseLogLevel("DEBUG: cache miss").level).toBe("debug");
  });
  it("leaves ambiguous lines unknown instead of guessing", () => {
    for (const l of ["listening on :3000", "info: lowercase prose", "Retry error occurred", "Unhandled exception in handler", '{"msg":"x"}', "{not json", '{"level":"loud"}']) {
      expect(parseLogLevel(l)).toEqual({});
    }
  });
  it("ignores the stream: stderr is not error, stdout is not info", () => {
    expect(parseLogLevel("listening on :3000", "stderr")).toEqual({});
    expect(parseLogLevel("something", "stdout")).toEqual({});
    expect(parseLogLevel("INFO started", "stderr").level).toBe("info");
  });
  it("does not change inferSeverity's failure-word fallback", () => {
    expect(inferSeverity("Unhandled exception in handler").severity).toBe("error");
  });
  it("maps severities to the four filter levels", () => {
    expect(toLogLevel("unknown")).toBeUndefined();
    expect(toLogLevel("fatal")).toBe("error");
  });
});

describe("withLogLevel", () => {
  it("keeps a producer-set level and parses otherwise", () => {
    const set = { line: "ERROR x", level: "info" as const, levelSource: "simulated" as const };
    expect(withLogLevel(set)).toBe(set);
    expect(withLogLevel({ line: "WARN y" })).toMatchObject({ level: "warn", levelSource: "parsed" });
    expect(withLogLevel({ line: "plain", stream: "stderr" })).toEqual({ line: "plain", stream: "stderr" });
  });
});

describe("logsim producer", () => {
  const ago = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
  const actor = { type: "user", id: "u1", name: "Ada" };
  const svc = (kind: string, chaos?: string) => ({
    id: "svc", name: "svc", kind, source: { type: "image", image: "x" }, size: "small", replicas: 1, port: 3000,
    env: chaos ? [{ key: "ZENITH_CHAOS", value: chaos }] : [], ownership: "managed", ...(kind === "cron" ? { schedule: "* * * * *" } : {}),
  });
  const seed = async (kind: string, chaos?: string) => {
    const { resetDb } = await import("@/lib/db/store");
    const manifest = { version: 1, services: [svc(kind, chaos)], resources: [], routes: [], bindings: [] };
    resetDb({
      environments: [{ id: "env", projectId: "p1", name: "s", class: "sandbox", connectionId: "c1", region: "local", deployedRevisionId: "rev", policies: { approvalRequired: false, allowStatefulDeletion: false }, baseDomain: "t", createdAt: ago(500) }] as never,
      revisions: [{ id: "rev", projectId: "p1", number: 1, manifest, message: "r", author: actor, createdAt: ago(60) }] as never,
      deployments: [{ id: "dep", projectId: "p1", environmentId: "env", revisionId: "rev", status: "succeeded", createdAt: ago(20), endedAt: ago(20), steps: [], outputs: [], approved: true, actor }] as never,
    });
  };

  for (const [kind, chaos] of [["web", "degrade"], ["worker", "degrade"], ["cron", undefined]] as const) {
    it(`${kind}: every line has a simulated level that agrees with its text and is deterministic`, async () => {
      await seed(kind, chaos);
      const a = getServiceLogs("env", "svc");
      expect(a.length).toBeGreaterThan(20);
      for (const l of a) {
        expect(l.levelSource).toBe("simulated");
        expect(parseLogLevel(l.line).level).toBe(l.level);
      }
      expect(new Set(a.map((l) => l.level)).size).toBeGreaterThan(kind === "cron" ? 0 : 1);
      expect(getServiceLogs("env", "svc").map((l) => l.level)).toEqual(a.map((l) => l.level));
    });
  }
});
