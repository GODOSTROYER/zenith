import { describe, expect, it } from "vitest";
import {
  alertCountLabel,
  monthlyLabel,
  overviewRows,
  primaryDomain,
  runningOutputs,
  sparkPoints,
  tileLabels,
} from "@/lib/view/project-views-overview";
import { runningNodes } from "@/lib/view/project-views-model";
import type { ManifestGraph } from "@/lib/view/manifest-shape";

const svc = (id: string, kind: string, extra: Record<string, unknown> = {}) =>
  ({ id, name: id, kind, ownership: "managed", replicas: 1, size: "small", source: { type: "git", repo: "kepler/atlas", contextDir: `src/${id}` }, ...extra }) as never;

const manifest: ManifestGraph = {
  services: [svc("worker", "worker"), svc("web", "web", { replicas: 2 }), svc("api", "web", { replicas: 3 })],
  resources: [
    { id: "pg", name: "Postgres", kind: "postgres", ownership: "managed" } as never,
    { id: "ext", name: "Stripe", kind: "redis", ownership: "external" } as never,
  ],
  routes: [
    { id: "r1", host: "atlas.zenith.app", managedDns: true, tls: true } as never,
    { id: "r2", host: "api.atlas.app", managedDns: false, tls: true } as never,
  ],
  bindings: [
    { id: "b1", from: "r1", to: "web", capability: "http" } as never,
    { id: "b2", from: "r2", to: "api", capability: "http" } as never,
  ],
};

describe("07 overview selectors", () => {
  it("words the alert count", () => {
    expect(alertCountLabel(0)).toBe("No active alerts");
    expect(alertCountLabel(1)).toBe("1 active alert");
    expect(alertCountLabel(3)).toBe("3 active alerts");
  });

  it("uses deployment outputs only when that deployment put the running revision live", () => {
    const outputs = [{ kind: "url", value: "https://web--staging.sandbox.dev", targetId: "web", simulated: true }] as never[];
    expect(runningOutputs({ revisionId: "rev-3", status: "succeeded", outputs }, "rev-3")).toBe(outputs);
    expect(runningOutputs({ revisionId: "rev-4", status: "failed", outputs }, "rev-3")).toBeUndefined();
    expect(runningOutputs({ revisionId: "rev-3", status: "applying", outputs }, "rev-3")).toBeUndefined();
    expect(runningOutputs(undefined, "rev-3")).toBeUndefined();
  });

  it("picks the first service with an address as the domain, preferring provider outputs", () => {
    expect(primaryDomain(manifest)?.host).toBe("atlas.zenith.app");
    const outputs = [{ kind: "url", value: "https://web--staging.sandbox.dev", targetId: "web", simulated: true }] as never[];
    expect(primaryDomain(manifest, outputs)).toMatchObject({ host: "web--staging.sandbox.dev", state: "rehearsal" });
    expect(primaryDomain({ ...manifest, routes: [], bindings: [] })).toBeNull();
  });

  it("builds one row per node with role, address, instances and estimated cost", () => {
    const rows = overviewRows(manifest, runningNodes(manifest), {
      breakdown: { rows: [{ id: "web", name: "web", kind: "service · web", usd: 12 }, { id: "pg", name: "Postgres", kind: "resource · postgres", usd: 18.5 }] },
    });
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(rows.map((r) => r.id)).toEqual(["worker", "web", "api", "pg", "ext"]);
    expect(by.web).toMatchObject({ address: { text: "atlas.zenith.app" }, instances: 2, costLabel: "$12", role: "Website" });
    expect(by.api).toMatchObject({ address: { text: "api.atlas.app" }, instances: 3, costUsd: undefined, costLabel: "—" });
    expect(by.worker.address?.text).toBe("src/worker");
    expect(by.pg).toMatchObject({ instances: 1, costLabel: "$18.50", address: null });
    expect(by.ext.instances).toBeNull();
  });

  it("shows only a host for recorded route/connection addresses and preserves a real source folder", () => {
    const configured = { ...manifest, routes: manifest.routes.map(r => r.id === "r1"
      ? {...r, host: "bad:private@site.example", pathPrefix: "/PRIVATE_PATH"} : {...r, host: "api.example:8080", pathPrefix: "/PRIVATE_PATH"}) };
    const by = Object.fromEntries(overviewRows(configured, runningNodes(configured), {outputs: [
      {key:"db", label:"Database", kind:"connection", targetId:"pg", value:"postgres://example:PRIVATE_PASS@db.example:5432/PRIVATE_DB?token=PRIVATE_QUERY#PRIVATE_FRAGMENT"},
    ]}).map(r => [r.id, r]));
    expect(by.web.address).toBeNull();
    expect(by.api.address?.text).toBe("api.example:8080");
    expect(by.pg.address?.text).toBe("db.example:5432");
    expect(by.worker.address?.text).toBe("src/worker");
    expect(JSON.stringify(by)).not.toContain("PRIVATE_");
  });

  it("shows only a proven node estimate, preserving explicit zero without calling unpriced or invalid nodes free", () => {
    const breakdown = {rows: [{id: "api", name: "API", kind: "service", usd: 0}],
      cost: {deployedPerNodeMonthlyUsd: {web: 0, worker: 0.004, pg: Number.NaN}}};
    const by = Object.fromEntries(overviewRows(manifest, runningNodes(manifest), {breakdown}).map(r => [r.id, r]));
    expect(by.web).toMatchObject({costUsd: 0, costLabel: "$0"});
    expect(by.api).toMatchObject({costUsd: 0, costLabel: "$0"});
    expect(by.worker).toMatchObject({costUsd: 0.004, costLabel: "<$0.01"});
    expect(by.pg).toMatchObject({costUsd: undefined, costLabel: "—"});
    expect(by.ext).toMatchObject({costUsd: undefined, costLabel: "—"});
  });

  it("shows no price at all without a cost breakdown", () => {
    const rows = overviewRows(manifest, runningNodes(manifest));
    expect(rows.every((r) => r.costUsd === undefined && r.costLabel === "—")).toBe(true);
  });

  it("names tiles after the primary service and formats the phone cost", () => {
    expect(tileLabels("api")).toEqual({
      rps: { desktop: "API requests / s", phone: "API req/s" },
      latency_p95: { desktop: "API response time · p95", phone: "API latency" },
      cpu: { desktop: "API CPU", phone: "API CPU" },
    });
    expect(monthlyLabel(65)).toBe("$65/mo");
    expect(monthlyLabel(undefined)).toBeNull();
    expect(monthlyLabel(Number.NaN)).toBeNull();
  });

  it("averages long series into sparkline buckets", () => {
    expect(sparkPoints([1, 2, 3])).toEqual([1, 2, 3]);
    const long = Array.from({ length: 60 }, (_, i) => i);
    const pts = sparkPoints(long, 6);
    expect(pts).toHaveLength(6);
    expect(pts[0]).toBe(4.5);
    expect(pts[5]).toBe(54.5);
  });
});
