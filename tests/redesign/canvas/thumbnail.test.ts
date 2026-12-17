/**
 * ServiceGraphThumbnail's pure layout: manifest → drawn graph (routes folded
 * like the canvas) → `layoutGraph` → centres scaled into the box.
 */
import { describe, expect, it } from "vitest";
import {
  foldedRouteIds,
  THUMBNAIL_BOX,
  thumbnailBox,
  thumbnailGraph,
  thumbnailLabel,
  thumbnailLayout,
  type ThumbnailLayout,
} from "@/components/canvas/service-graph-thumbnail";
import { layoutGraph } from "@/components/map/layout";
import type { ManifestGraph } from "@/lib/view";
import { atlas, bind, res, route, svc } from "../view/fixtures";

const empty = (): ManifestGraph => ({ services: [], resources: [], routes: [], bindings: [] });

function expectInside(l: ThumbnailLayout) {
  for (const n of l.nodes) {
    expect(n.x - l.tile / 2).toBeGreaterThanOrEqual(0);
    expect(n.x + l.tile / 2).toBeLessThanOrEqual(l.width);
    expect(n.y - l.tile / 2).toBeGreaterThanOrEqual(0);
    expect(n.y + l.tile / 2).toBeLessThanOrEqual(l.height);
  }
}

function expectNoOverlap(l: ThumbnailLayout) {
  for (let i = 0; i < l.nodes.length; i++)
    for (let j = i + 1; j < l.nodes.length; j++) {
      const a = l.nodes[i];
      const b = l.nodes[j];
      const apart = Math.abs(a.x - b.x) >= l.tile || Math.abs(a.y - b.y) >= l.tile;
      expect(apart, `${a.id} overlaps ${b.id}`).toBe(true);
    }
}

describe("thumbnailGraph", () => {
  it("folds a route bound (http) to exactly one service and drops its edge", () => {
    const g = thumbnailGraph(atlas());
    expect(g.nodes.map((n) => n.id).sort()).toEqual(["api", "cache", "pg", "web", "worker"]);
    expect(g.nodes.find((n) => n.id === "pg")).toMatchObject({ mark: "postgres", stratum: "resource", name: "pg" });
    expect(g.nodes.find((n) => n.id === "web")).toMatchObject({ mark: "nodejs", stratum: "service" });
    const l = thumbnailLayout({ manifest: atlas() });
    expect(l.edges.map((e) => `${e.source}>${e.target}`).sort()).toEqual(["api>pg", "web>api", "worker>cache"]);
  });

  it("draws a route bound to two services, or to none, as its own node", () => {
    const m: ManifestGraph = {
      services: [svc("a"), svc("b")],
      resources: [],
      routes: [route("shared", "x.example.com"), route("loose", "y.example.com"), route("one", "z.example.com")],
      bindings: [bind("1", "shared", "a", "http"), bind("2", "shared", "b", "http"), bind("3", "one", "a", "http")],
    };
    expect([...foldedRouteIds(m)]).toEqual(["one"]);
    const g = thumbnailGraph(m);
    expect(g.nodes.filter((n) => n.stratum === "route").map((n) => n.id)).toEqual(["shared", "loose"]);
    expect(g.nodes.find((n) => n.id === "shared")).toMatchObject({ mark: "web", name: "x.example.com" });
  });

  it("folds a route with two http bindings to the same service", () => {
    const m: ManifestGraph = {
      services: [svc("a")],
      resources: [],
      routes: [route("r", "a.example.com")],
      bindings: [bind("1", "r", "a", "http"), bind("2", "r", "a", "http")],
    };
    expect(foldedRouteIds(m).has("r")).toBe(true);
  });
});

describe("thumbnailLayout", () => {
  it("returns no nodes for an empty manifest or no input", () => {
    expect(thumbnailLayout({ manifest: empty() }).nodes).toEqual([]);
    expect(thumbnailLayout({}).nodes).toEqual([]);
  });

  it("fits atlas inside the md box without overlapping tiles, columns left to right", () => {
    const l = thumbnailLayout({ manifest: atlas() }, THUMBNAIL_BOX.md);
    expect(l.width).toBe(374);
    expect(l.height).toBe(164);
    expectInside(l);
    expectNoOverlap(l);
    const at = (id: string) => l.nodes.find((n) => n.id === id)!;
    expect(at("pg").x).toBeGreaterThan(at("api").x);
    expect(at("cache").x).toBeGreaterThan(at("worker").x);
  });

  it("fits atlas inside the sm box and a custom box", () => {
    for (const box of [THUMBNAIL_BOX.sm, thumbnailBox({ width: 320, height: 180 })]) {
      const l = thumbnailLayout({ manifest: atlas() }, box);
      expectInside(l);
      expectNoOverlap(l);
    }
  });

  it("centres the graph in the box", () => {
    const l = thumbnailLayout({ manifest: atlas() });
    const xs = l.nodes.map((n) => n.x);
    const ys = l.nodes.map((n) => n.y);
    expect((Math.min(...xs) + Math.max(...xs)) / 2).toBeCloseTo(l.width / 2, 0);
    expect((Math.min(...ys) + Math.max(...ys)) / 2).toBeCloseTo(l.height / 2, 0);
  });

  it("puts a single node in the middle", () => {
    const l = thumbnailLayout({ nodes: [{ id: "web", mark: "nextjs" }] });
    expect(l.nodes).toEqual([{ id: "web", mark: "nextjs", stratum: "service", x: 187, y: 82 }]);
    expect(l.tile).toBe(40);
  });

  it("preserves the layout's aspect (one scale for both axes)", () => {
    const l = thumbnailLayout({
      nodes: [
        { id: "a", mark: "web" },
        { id: "b", mark: "web" },
        { id: "db", mark: "postgres", stratum: "resource" },
      ],
      edges: [
        { source: "a", target: "db" },
        { source: "b", target: "db" },
      ],
    });
    const [a, b, db] = ["a", "b", "db"].map((id) => l.nodes.find((n) => n.id === id)!);
    // layoutGraph: the scale between the two drawings is the same on both axes
    const laid = layoutGraph(
      [
        { id: "a", stratum: "service" },
        { id: "b", stratum: "service" },
        { id: "db", stratum: "resource" },
      ],
      [
        { source: "a", target: "db" },
        { source: "b", target: "db" },
      ]
    );
    const sx = (db.x - a.x) / (laid.db.x - laid.a.x);
    const sy = (b.y - a.y) / (laid.b.y - laid.a.y);
    expect(sx).toBeCloseTo(sy, 2);
    expect(sx).toBeLessThanOrEqual(THUMBNAIL_BOX.md.maxScale + 0.002);
  });

  it("draws an elbow across columns and a straight line within one, endpoints on the tile faces", () => {
    const l = thumbnailLayout({
      nodes: [
        { id: "b", mark: "api" },
        { id: "db", mark: "postgres", stratum: "resource" },
        { id: "cache", mark: "redis", stratum: "resource" },
      ],
      edges: [
        { source: "b", target: "db" },
        { source: "db", target: "cache" },
      ],
    });
    const at = (id: string) => l.nodes.find((n) => n.id === id)!;
    // two resources share the data column: a straight vertical
    const dc = l.edges.find((e) => e.target === "cache")!;
    expect(at("cache").x).toBe(at("db").x);
    expect(dc.path).toMatch(/^M[\d.]+ [\d.]+V[\d.]+$/);
    expect(Math.abs(dc.from.y - at("db").y)).toBeCloseTo(l.tile / 2, 0);
    const bdb = l.edges.find((e) => e.target === "db")!;
    expect(bdb.path).toMatch(/H/);
    expect(bdb.from.x).toBeCloseTo(at("b").x + l.tile / 2, 0);
    expect(bdb.to.x).toBeCloseTo(at("db").x - l.tile / 2, 0);
    expect(bdb.to.y).toBe(at("db").y);
  });

  it("drops unknown, self and duplicate edges", () => {
    const l = thumbnailLayout({
      nodes: [
        { id: "a", mark: "web" },
        { id: "b", mark: "web", stratum: "resource" },
      ],
      edges: [
        { source: "a", target: "b" },
        { source: "a", target: "b" },
        { source: "a", target: "a" },
        { source: "a", target: "ghost" },
      ],
    });
    expect(l.edges).toHaveLength(1);
  });

  it("shrinks tiles for a dense graph so they never overlap", () => {
    const nodes = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, mark: "web" as const }));
    const l = thumbnailLayout({ nodes }, THUMBNAIL_BOX.sm);
    expect(l.tile).toBeLessThan(THUMBNAIL_BOX.sm.tile);
    expectInside(l);
    expectNoOverlap(l);
  });

  it("prefers the manifest over explicit nodes", () => {
    const l = thumbnailLayout({ manifest: atlas(), nodes: [{ id: "x", mark: "web" }] });
    expect(l.nodes.some((n) => n.id === "x")).toBe(false);
  });
});

describe("thumbnailLabel", () => {
  it("names the project and its nodes", () => {
    const g = thumbnailGraph(atlas());
    expect(thumbnailLabel("Atlas", g.nodes)).toBe("Atlas: web, api, worker, pg and 1 more");
    expect(thumbnailLabel("Atlas", g.nodes.slice(0, 2))).toBe("Atlas: web, api");
    expect(thumbnailLabel(undefined, [{ id: "x", mark: "web" }])).toBe("Service graph: x");
    expect(thumbnailLabel("Meridian", [])).toBe("Meridian: no services yet");
  });

  it("uses resource names, not kinds", () => {
    const m: ManifestGraph = { ...empty(), resources: [res("db", "postgres", { name: "orders" })] };
    expect(thumbnailLabel("P", thumbnailGraph(m).nodes)).toBe("P: orders");
  });
});
