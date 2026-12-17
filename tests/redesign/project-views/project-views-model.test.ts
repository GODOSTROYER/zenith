import { describe, expect, it } from "vitest";
import { formatMetric, healthySummary, primaryServiceId, runningNodes, subjectName, utcClock } from "@/lib/view/project-views-model";
import type { ManifestGraph } from "@/lib/view/manifest-shape";

const svc = (id: string, kind: string, extra: Record<string, unknown> = {}) =>
  ({ id, name: id, kind, ownership: "managed", replicas: 1, size: "small", source: { type: "image", image: "nginx" }, ...extra }) as never;

const manifest: ManifestGraph = {
  services: [svc("web", "web"), svc("api", "web"), svc("worker", "worker")],
  resources: [{ id: "pg", name: "Postgres", kind: "postgres", ownership: "managed" } as never],
  routes: [
    { id: "r1", host: "atlas.zenith.app", managedDns: true } as never,
    { id: "r2", host: "api.atlas.app", managedDns: false } as never,
  ],
  bindings: [
    { id: "b1", from: "r1", to: "web", capability: "http" } as never,
    { id: "b2", from: "r2", to: "api", capability: "http" } as never,
  ],
};

describe("project-views model", () => {
  it("lists services then resources", () => {
    expect(runningNodes(manifest).map((n) => [n.id, n.nodeType])).toEqual([
      ["web", "service"],
      ["api", "service"],
      ["worker", "service"],
      ["pg", "resource"],
    ]);
    expect(runningNodes(undefined)).toEqual([]);
  });

  it("picks the API service as the tiles' subject", () => {
    expect(primaryServiceId(manifest)).toBe("api");
    expect(primaryServiceId({ ...manifest, bindings: [] })).toBe("web");
    expect(primaryServiceId({ ...manifest, services: [] })).toBeUndefined();
    expect(subjectName("api")).toBe("API");
    expect(subjectName("checkout")).toBe("Checkout");
    expect(subjectName("web")).toBe("Web");
  });

  it("formats metrics as the design writes them", () => {
    expect(formatMetric("rps", 1800)).toBe("1,800");
    expect(formatMetric("latency_p95", 1800)).toBe("1.8 s");
    expect(formatMetric("latency_p95", 1000)).toBe("1 s");
    expect(formatMetric("latency_p95", 96)).toBe("96 ms");
    expect(formatMetric("cpu", 94)).toBe("94%");
    expect(formatMetric("memory", 430)).toBe("430 MiB");
    expect(formatMetric("memory", 1229)).toBe("1.2 GiB");
    expect(formatMetric("errors", 1.2)).toBe("1.2%");
    expect(formatMetric("errors", 2)).toBe("2%");
  });

  it("counts healthy nodes, ignoring planned and not-deployed", () => {
    expect(
      healthySummary([{ state: "online", healthChecked: true }, { state: "degraded" }, { state: "linked" }, { state: "planned" }, { state: "online", healthChecked: false }])
    ).toEqual({ healthy: 1, total: 2 });
  });

  it("reads a UTC clock", () => {
    expect(utcClock("2026-12-16T09:57:12.000Z")).toBe("09:57");
    expect(utcClock("2026-12-16T09:57:12.000Z", true)).toBe("09:57:12");
    expect(utcClock("nope")).toBe("");
  });
});
