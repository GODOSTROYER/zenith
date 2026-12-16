/**
 * Layout (F-canvas item 1): LR keeps semantic columns as on screen 05
 * (web → api/worker → Postgres/Redis); TB stacks one column for phones in
 * depth-first order; no two cards ever overlap.
 */
import { describe, expect, it } from "vitest";
import {
  CARD_SIZE,
  NODE_SIZE,
  STACK_GAP,
  SIDE_SOURCE,
  edgeHandles,
  layoutGraph,
  nodeHandles,
  nodeSize,
  type LayoutInput,
} from "@/components/map/layout";

const nodes: LayoutInput[] = [
  { id: "web", stratum: "service" },
  { id: "api", stratum: "service" },
  { id: "worker", stratum: "service" },
  { id: "pg", stratum: "resource" },
  { id: "redis", stratum: "resource" },
];
const edges = [
  { source: "web", target: "api" },
  { source: "web", target: "worker" },
  { source: "api", target: "pg" },
  { source: "worker", target: "redis" },
];

function overlaps(pos: Record<string, { x: number; y: number }>, size: { width: number; height: number }) {
  const ids = Object.keys(pos);
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const a = pos[ids[i]];
      const b = pos[ids[j]];
      if (Math.abs(a.x - b.x) < size.width && Math.abs(a.y - b.y) < size.height) return [ids[i], ids[j]];
    }
  return null;
}

describe("layoutGraph LR", () => {
  it("draws 05: web left, api/worker middle, data right", () => {
    const p = layoutGraph(nodes, edges);
    expect(p.web.x).toBeLessThan(p.api.x);
    expect(p.api.x).toBe(p.worker.x);
    expect(p.api.x).toBeLessThan(p.pg.x);
    expect(p.pg.x).toBe(p.redis.x);
    expect(p.api.y).toBeLessThan(p.worker.y);
    expect(overlaps(p, NODE_SIZE.service)).toBeNull();
  });

  it("puts unfolded routes in a column before every service", () => {
    const p = layoutGraph([{ id: "r", stratum: "route" }, ...nodes], [{ source: "r", target: "web" }, ...edges]);
    expect(p.r.x).toBeLessThan(p.web.x);
  });

  it("puts every resource after the deepest service, even unconnected ones", () => {
    const p = layoutGraph([...nodes, { id: "q", stratum: "resource" }], edges);
    expect(p.q.x).toBe(p.pg.x);
    expect(overlaps(p, NODE_SIZE.resource)).toBeNull();
  });

  it("survives a cycle between services", () => {
    const p = layoutGraph(
      [
        { id: "a", stratum: "service" },
        { id: "b", stratum: "service" },
      ],
      [
        { source: "a", target: "b" },
        { source: "b", target: "a" },
      ]
    );
    expect(Number.isFinite(p.a.x) && Number.isFinite(p.b.x)).toBe(true);
    expect(overlaps(p, NODE_SIZE.service)).toBeNull();
  });

  it("matches the measured card size", () => {
    expect(NODE_SIZE.service).toEqual({ width: 248, height: 124 });
    expect(nodeSize("service", "compact")).toEqual(CARD_SIZE.compact);
  });
});

describe("layoutGraph TB", () => {
  it("stacks one column in depth-first order, like the 05 phone frame", () => {
    const p = layoutGraph(nodes, edges, { direction: "TB" });
    expect(new Set(Object.values(p).map((q) => q.x))).toEqual(new Set([0]));
    const order = Object.keys(p).sort((a, b) => p[a].y - p[b].y);
    expect(order).toEqual(["web", "api", "pg", "worker", "redis"]);
    expect(p.api.y - p.web.y).toBe(CARD_SIZE.compact.height + STACK_GAP);
    expect(overlaps(p, CARD_SIZE.compact)).toBeNull();
  });

  it("brackets edges that skip cards with the side handles", () => {
    const p = layoutGraph(nodes, edges, { direction: "TB" });
    expect(edgeHandles("TB", p.web, p.api)).toEqual({});
    expect(edgeHandles("TB", p.web, p.worker)).toEqual({ sourceHandle: SIDE_SOURCE, targetHandle: "side-target" });
    expect(edgeHandles("LR", p.web, p.worker)).toEqual({});
    expect(nodeHandles("TB", CARD_SIZE.compact).map((h) => h.position)).toEqual(["top", "bottom", "right", "right"]);
    expect(nodeHandles("LR", CARD_SIZE.full).map((h) => h.position)).toEqual(["left", "right"]);
  });

  it("includes nodes that only sit in a cycle", () => {
    const p = layoutGraph(
      [
        { id: "a", stratum: "service" },
        { id: "b", stratum: "service" },
      ],
      [
        { source: "a", target: "b" },
        { source: "b", target: "a" },
      ],
      { direction: "TB" }
    );
    expect(Object.keys(p).sort()).toEqual(["a", "b"]);
  });
});
