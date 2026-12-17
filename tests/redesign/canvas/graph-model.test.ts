/**
 * The graph the canvas draws (F-canvas item 1): routes fold into the service
 * they serve, every card carries the view fields the design shows (mark,
 * address, status, meta), and staged changes keep their diff semantics.
 */
import { describe, expect, it } from "vitest";
import type { AnyManifest, ChangeItem, Output } from "@/lib/domain/types";
import { buildGraph, changeLine, contextKey, diffKey, routesByService, type HealthPayload } from "@/components/map/graph-model";
import { atlas, bind, route } from "../view/fixtures";

const manifest = (patch: Partial<AnyManifest> = {}): AnyManifest => ({ version: 1, ...atlas(), ...patch }) as AnyManifest;

const base = { changeset: undefined, health: undefined, deployed: true, liveTargets: [] as string[] };

const health: HealthPayload = {
  simulated: true,
  services: {
    web: { status: "ok", replicasReady: 1, replicasDesired: 1, latencyMs: 20 },
    api: { status: "ok", replicasReady: 0, replicasDesired: 3, latencyMs: 20, reason: "Out of memory" },
    worker: { status: "degraded", replicasReady: 1, replicasDesired: 2, latencyMs: 20 },
  },
};

const node = (g: ReturnType<typeof buildGraph>, id: string) => g.allRaw.find((n) => n.id === id);

describe("route folding", () => {
  it("does not draw a route bound to exactly one service, and drops its binding edge", () => {
    const g = buildGraph({ ...base, manifest: manifest() });
    expect(g.allRaw.map((n) => n.id)).toEqual(["web", "api", "worker", "pg", "cache"]);
    expect(g.allEdges.map((e) => e.id)).toEqual(["b3", "b4", "b5"]);
    expect(g.allRaw.some((n) => n.stratum === "route")).toBe(false);
  });

  it("shows the folded route's host on the service card and keeps the route data", () => {
    const g = buildGraph({ ...base, manifest: manifest() });
    expect(node(g, "web")?.data.address).toBe("atlas.zenith.app");
    expect(node(g, "api")?.data.address).toBe("api.atlas.app");
    expect(node(g, "web")?.data.routeIds).toEqual(["r-web"]);
    expect(g.routesByService.api.map((r) => r.host)).toEqual(["api.atlas.app"]);
  });

  it("keeps a route bound to no service, or to several, as its own node", () => {
    const m = manifest();
    m.routes.push(route("r-lost", "lost.atlas.app"), route("r-both", "both.atlas.app"));
    m.bindings.push(bind("b6", "r-both", "web", "http"), bind("b7", "r-both", "api", "http"));
    const g = buildGraph({ ...base, manifest: m });
    expect(node(g, "r-lost")?.stratum).toBe("route");
    expect(node(g, "r-lost")?.data.mark).toBe("web");
    expect(node(g, "r-both")?.data.sub).toMatch(/several services/);
    expect(g.allEdges.filter((e) => e.source === "r-both").map((e) => e.target)).toEqual(["web", "api"]);
    expect(routesByService(m).web.map((r) => r.id)).toEqual(["r-web"]);
  });

  it("marks a service live while a deployment touches its folded route", () => {
    const g = buildGraph({ ...base, manifest: manifest(), liveTargets: ["r-web"] });
    expect(node(g, "web")?.data.live).toBe(true);
  });
});

describe("card fields", () => {
  it("fills mark, role, address and replicas from the view selectors", () => {
    const g = buildGraph({ ...base, manifest: manifest() });
    expect(node(g, "web")?.data).toMatchObject({ mark: "nodejs", roleLabel: "Website", meta: { kind: "replicas", count: 1 } });
    expect(node(g, "api")?.data).toMatchObject({ mark: "python", roleLabel: "API service", meta: { kind: "replicas", count: 3 } });
    expect(node(g, "worker")?.data.address).toBe("src/worker");
    expect(node(g, "pg")?.data).toMatchObject({ mark: "postgres", roleLabel: "Database" });
    expect(node(g, "pg")?.data.address).toBeUndefined();
  });

  it("uses deployment outputs for resource connection addresses and flags simulated ones", () => {
    const outputs: Output[] = [
      { key: "pg", label: "pg", kind: "connection", value: "postgres://user:pw@db.internal/atlas", targetId: "pg", simulated: true },
    ];
    const g = buildGraph({ ...base, manifest: manifest(), outputs });
    expect(node(g, "pg")?.data).toMatchObject({ address: "db.internal/atlas", addressSimulated: true });
  });

  it("shows Direct for linked nodes and the provider when hosted elsewhere", () => {
    const m = manifest();
    m.resources[0] = { ...m.resources[0], ownership: "referenced" };
    const g = buildGraph({ ...base, manifest: m, hostingLabel: "AWS" });
    expect(node(g, "pg")?.data.meta).toEqual({ kind: "direct" });
    expect(node(g, "pg")?.data.status?.label).toBe("Linked");
    expect(node(g, "web")?.data.meta).toEqual({ kind: "provider", label: "AWS" });
  });
});

describe("status", () => {
  it("is Not deployed when the environment has no deployed revision", () => {
    const g = buildGraph({ ...base, manifest: manifest(), environment: { deployedRevisionId: undefined }, health });
    expect(node(g, "web")?.data.status?.label).toBe("Not deployed");
    expect(node(g, "web")?.data.health).toBe("idle");
  });

  it("reads health per service: Online, Crashed, Degraded — simulated says so", () => {
    const g = buildGraph({ ...base, manifest: manifest(), environment: { deployedRevisionId: "rev2" }, health });
    expect(node(g, "web")?.data.status).toMatchObject({ label: "Online", tone: "ok", simulated: true });
    expect(node(g, "api")?.data.status).toMatchObject({ label: "Crashed", tone: "err" });
    expect(node(g, "worker")?.data.status?.label).toBe("Degraded");
    expect(node(g, "web")?.data.healthLabel).toMatch(/^Simulated health: Online/);
    expect(node(g, "api")?.data.health).toBe("err");
  });

  it("is Planned for a node the changeset creates", () => {
    const create: ChangeItem = { op: "create", nodeType: "service", nodeId: "worker", nodeName: "worker", costDeltaUsd: 5, explanation: "", risk: "low" };
    const g = buildGraph({ ...base, manifest: manifest(), changeset: { items: [create] }, environment: { deployedRevisionId: "rev2" }, health });
    expect(node(g, "worker")?.data.status?.label).toBe("Planned");
    expect(node(g, "worker")?.data.diff).toBe("create");
  });

  it("still works for callers that pass only `deployed`", () => {
    expect(node(buildGraph({ ...base, manifest: manifest(), deployed: false }), "web")?.data.status?.label).toBe("Not deployed");
    expect(node(buildGraph({ ...base, manifest: manifest(), health }), "web")?.data.status?.label).toBe("Online");
  });
});

describe("staged changes", () => {
  it("turns a staged update into a change line", () => {
    const update: ChangeItem = {
      op: "update",
      nodeType: "service",
      nodeId: "api",
      nodeName: "api",
      fields: [{ field: "replicas", before: 3, after: 4 }],
      costDeltaUsd: 8,
      explanation: "",
      risk: "low",
    };
    const g = buildGraph({ ...base, manifest: manifest(), changeset: { items: [update] } });
    expect(node(g, "api")?.data.changed).toBe("Scaling 3 → 4 replicas");
    expect(changeLine({ fields: [] })).toBe("Changed since the last deploy");
    expect(diffKey({ items: [update] })).not.toBe(diffKey({ items: [{ ...update, fields: [] }] }));
  });

  it("keeps a ghost node for a staged delete, with the deployed mark", () => {
    const deployed = manifest();
    const working = manifest({ resources: deployed.resources.filter((r) => r.id !== "cache"), bindings: deployed.bindings.filter((b) => b.to !== "cache") });
    const del: ChangeItem = { op: "delete", nodeType: "resource", nodeId: "cache", nodeName: "cache", costDeltaUsd: -7, explanation: "", risk: "low" };
    const g = buildGraph({ ...base, manifest: working, deployedManifest: deployed, changeset: { items: [del] } });
    expect(node(g, "cache")?.data).toMatchObject({ diff: "delete", mark: "redis", sub: "removed on next deploy" });
  });

  it("changes the context key when the drawing's extra inputs change", () => {
    expect(contextKey({ deployed: true })).not.toBe(contextKey({ deployed: false }));
    expect(contextKey({ deployed: true, environment: { deployedRevisionId: "a" } })).not.toBe(
      contextKey({ deployed: true, environment: { deployedRevisionId: "b" } })
    );
    expect(contextKey({ deployed: true, outputs: [] })).not.toBe(
      contextKey({ deployed: true, outputs: [{ key: "k", label: "l", kind: "url", value: "https://x.app", targetId: "web" }] })
    );
  });
});
