import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ALL_STUBS, STUB_DOMAINS, stubById } from "@/lib/stubs/registry";
import { isStubUnavailable, readStub, unavailableMessage, writeStub, type AnyReadStub, type AnyStub, type AnyWriteStub } from "@/lib/stubs/define";
import { metrics } from "@/lib/stubs/metrics";
import { health } from "@/lib/stubs/health";
import { simulation } from "@/lib/stubs/simulation";
import { renderLedger } from "../../../scripts/redesign/stubs-report";
import { NODES, NOW, READ_ARGS } from "./fixtures";

const entries: [string, string, AnyStub][] = Object.entries(STUB_DOMAINS).flatMap(([domain, stubs]) =>
  Object.entries(stubs).map(([verb, stub]): [string, string, AnyStub] => [domain, verb, stub])
);
const reads = entries.filter(([, , s]) => s.info.kind === "read");
const writes = entries.filter(([, , s]) => s.info.kind === "write");

/** The domains PLAN §6 assigns to slices — exactly these, no more. */
const PLAN_DOMAINS = [
  "projects", "usage", "billing", "access", "members", "approvals", "audit", "firstService", "github", "connections",
  "manifest", "plan", "drift", "readiness", "release", "metrics", "logs", "health", "notices", "alerts", "services",
  "bindings", "sources", "catalog", "domains", "healthChecks", "resources", "deployments", "revisions", "environments",
  "promotions", "incidents", "recovery", "backups", "tour", "simulation", "gimbal",
];

describe("stub registry", () => {
  it("covers exactly the PLAN §6 domains, one kebab-case file each", () => {
    expect(Object.keys(STUB_DOMAINS).sort()).toEqual([...PLAN_DOMAINS].sort());
    for (const domain of PLAN_DOMAINS) {
      const file = domain.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      expect(fs.existsSync(path.join(process.cwd(), "src/lib/stubs", `${file}.ts`)), file).toBe(true);
    }
  });

  it("has unique, domain.verb ids matching where each stub is registered", () => {
    const ids = ALL_STUBS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const [domain, verb, stub] of entries) {
      expect(stub.info.id).toMatch(/^[a-z][a-zA-Z]*\.[a-z][a-zA-Z]*$/);
      expect(stub.info.id).toBe(`${domain}.${verb}`);
      expect(stubById(stub.info.id)).toBe(stub.info);
    }
    expect(stubById("nope.nothing")).toBeUndefined();
  });

  it("documents every stub for the backend backlog", () => {
    for (const info of ALL_STUBS) {
      expect(["read", "write"], info.id).toContain(info.kind);
      expect(info.screens.length, info.id).toBeGreaterThan(0);
      for (const s of info.screens) expect(s, info.id).toMatch(/^(\d{2}[a-z]?|Share)$/);
      expect(info.summary.trim().length, info.id).toBeGreaterThan(40);
      expect(info.replaceWith.trim(), info.id).not.toBe("");
      expect(info.label.trim(), info.id).not.toBe("");
      // a plain, user-facing sentence: no trailing period (the notice adds one), no internal ids
      expect(info.label, info.id).not.toMatch(/\.$/);
      expect(info.label, info.id).not.toMatch(/[a-z]+\.[a-z]+[A-Z]|\(|\/api\//);
    }
  });

  it("has sample arguments for every read stub", () => {
    expect(Object.keys(READ_ARGS).sort()).toEqual(reads.map(([, , s]) => s.info.id).sort());
  });

  it.each(reads.map(([, , s]) => [s.info.id, s as AnyReadStub] as const))("%s is deterministic, plain JSON, and labelled example", async (id, stub) => {
    const args = READ_ARGS[id] ?? [];
    const a = await stub(...args);
    const b = await stub(...structuredClone(args));
    expect(a).toEqual(b);
    expect(a.provenance).toBe("example");
    expect(a.stubId).toBe(id);
    expect(JSON.parse(JSON.stringify(a.data))).toEqual(a.data);
  });

  it.each(writes.map(([, , s]) => [s.info.id, s as AnyWriteStub] as const))("%s changes nothing and says so", async (id, stub) => {
    const result = await stub();
    expect(result).toEqual({ ok: false, reason: "not_available", stubId: id, message: unavailableMessage(stub.info.label) });
    expect(result.message).toBe(`${stub.info.label}. Nothing was changed.`);
    expect(isStubUnavailable(result)).toBe(true);
  });

  it("keeps the folder browser-safe and free of hidden randomness", () => {
    const dir = path.join(process.cwd(), "src/lib/stubs");
    for (const file of fs.readdirSync(dir)) {
      const text = fs.readFileSync(path.join(dir, file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(text, file).not.toMatch(/from "node:|require\(|process\.env|\bfetch\(|Math\.random|Date\.now\(|new Date\(\)/);
      expect(text, file).not.toMatch(/@\/lib\/(db|server|engine|actions\/defs|providers)/);
    }
  });

  it("renders the ledger with every stub", () => {
    const ledger = renderLedger();
    for (const info of ALL_STUBS) expect(ledger).toContain(`\`${info.id}\``);
    expect(ledger).toContain(`${ALL_STUBS.length} stubs in ${Object.keys(STUB_DOMAINS).length} domains`);
  });
});

describe("define", () => {
  it("wraps example data and freezes the info", async () => {
    const info = { id: "demo.read", kind: "read", summary: "s", screens: ["01"], replaceWith: "r", label: "Demo" } as const;
    const stub = readStub({ ...info, screens: [...info.screens] }, (n: number) => ({ n }));
    expect(await stub(2)).toEqual({ data: { n: 2 }, provenance: "example", stubId: "demo.read" });
    expect(Object.isFrozen(stub.info)).toBe(true);
  });

  it("composes the unavailable sentence once", async () => {
    const stub = writeStub<[string]>({ id: "demo.write", kind: "write", summary: "s", screens: ["01"], replaceWith: "r", label: "Not yet!" });
    expect((await stub("x")).message).toBe("Not yet! Nothing was changed.");
    expect(unavailableMessage("Not available yet")).toBe("Not available yet. Nothing was changed.");
  });
});

describe("example data follows the design and the arguments", () => {
  it("gives Atlas api the design's numbers and other services their own", async () => {
    const api = (await metrics.current("env-1", "svc-api", { name: "api", now: NOW })).data;
    expect(api).toMatchObject({ rps: 1800, p95Ms: 1800, cpuPct: 94, memoryMiB: 430, simulated: true });
    const other = (await metrics.current("env-1", "svc-billing", { name: "billing", now: NOW })).data;
    expect(other.serviceId).toBe("svc-billing");
    expect(other.cpuPct).not.toBe(94);
  });

  it("ends a series at the current value and spaces it over the range", async () => {
    const { data } = await metrics.series("env-1", "svc-api", "cpu", "15m", { name: "api", now: NOW });
    expect(data.points).toHaveLength(31);
    expect(data.points.at(-1)).toEqual({ t: NOW, v: 94 });
    expect(data.limit).toBe(85);
  });

  it("returns one health record per node it was given", async () => {
    const { data } = await health.status("env-1", { nodes: NODES, now: NOW });
    expect(Object.keys(data).sort()).toEqual(NODES.map((n) => n.id).sort());
    expect(data["svc-api"]!.state).toBe("slow");
    expect(data["svc-web"]!.state).toBe("online");
  });

  it("projects CPU 94% → 71% for 3 → 4 replicas", async () => {
    const { data } = await simulation.projectUtilization(
      { environmentId: "env-1", serviceId: "svc-api", replicasFrom: 3, replicasTo: 4, trafficFactor: 1 },
      { name: "api", now: NOW }
    );
    expect([data.current, data.projected]).toEqual([94, 71]);
    expect(data.assumption).toBe("Assumes the same traffic, split evenly across four replicas.");
  });
});
