import { describe, expect, it } from "vitest";
import {
  buildChart,
  LATENCY_WINDOW_MS,
  MAX_TILES,
  niceMax,
  replicaTiles,
  toPoints,
} from "@/app/(product)/p/[slug]/observe/latency-series";

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const at = (secondsAgo: number) => new Date(NOW - secondsAgo * 1000).toISOString();

describe("toPoints", () => {
  it("returns nothing for missing or empty samples — never a filler line", () => {
    expect(toPoints(undefined, NOW)).toEqual([]);
    expect(toPoints([], NOW)).toEqual([]);
  });

  it("keeps only samples inside the 30 minute window, oldest first", () => {
    const pts = toPoints(
      [
        { at: at(10), ms: 30 },
        { at: at(40 * 60), ms: 99 }, // too old
        { at: at(1200), ms: 20 },
        { at: at(-60), ms: 77 }, // in the future
      ],
      NOW
    );
    expect(pts.map((p) => p.ms)).toEqual([20, 30]);
  });

  it("drops malformed samples instead of repairing them", () => {
    const pts = toPoints(
      [
        { at: "not a date", ms: 10 },
        { at: at(5), ms: Number.NaN },
        { at: at(5), ms: -3 },
        { at: at(5), ms: 12 },
      ],
      NOW
    );
    expect(pts).toHaveLength(1);
    expect(pts[0].ms).toBe(12);
  });
});

describe("niceMax", () => {
  it("rounds up to a readable axis maximum", () => {
    expect(niceMax(61)).toBe(80);
    expect(niceMax(80)).toBe(80);
    expect(niceMax(401)).toBe(500);
    expect(niceMax(1500)).toBe(2000);
    expect(niceMax(0)).toBe(10);
    expect(niceMax(Number.NaN)).toBe(10);
  });
});

describe("buildChart", () => {
  const web = { id: "web", name: "web", points: toPoints([{ at: at(1800), ms: 40 }, { at: at(900), ms: 60 }, { at: at(0), ms: 50 }], NOW) };
  const worker = { id: "worker", name: "worker", points: [] };

  it("spans exactly the window: oldest sample at the left edge, newest at the right", () => {
    const m = buildChart([web], { now: NOW });
    const [line] = m.lines;
    const first = Number(line.path.split(" ")[0].split(",")[0]);
    expect(first).toBeCloseTo(m.plot.left, 0);
    expect(line.end.x).toBeCloseTo(m.plot.right, 0);
    expect(line.end.ms).toBe(50);
    expect(m.xTicks.map((t) => t.label)).toEqual(["30 min ago", "20", "10", "now"]);
  });

  it("scales the ms axis from 0 to a round maximum above the data", () => {
    const m = buildChart([web], { now: NOW });
    expect(m.yMax).toBe(80);
    expect(m.yTicks[0]).toMatchObject({ value: 0, y: m.plot.bottom });
    expect(m.yTicks.at(-1)).toMatchObject({ value: 80, y: m.plot.top });
  });

  it("reports a series with no samples as empty and draws no line for it", () => {
    const m = buildChart([web, worker], { now: NOW });
    expect(m.lines.map((l) => l.id)).toEqual(["web"]);
    expect(m.empty).toEqual([{ id: "worker", name: "worker" }]);
  });

  it("is entirely empty when no series has samples", () => {
    const m = buildChart([worker], { now: NOW });
    expect(m.lines).toEqual([]);
    expect(m.empty).toHaveLength(1);
  });

  it("defaults to a 30 minute window", () => {
    expect(LATENCY_WINDOW_MS).toBe(30 * 60 * 1000);
  });
});

describe("replicaTiles", () => {
  it("derives N-of-M tiles: the first N are ready", () => {
    const t = replicaTiles(2, 3);
    expect(t.tiles.map((x) => x.ready)).toEqual([true, true, false]);
    expect(t).toMatchObject({ ready: 2, desired: 3, hidden: 0 });
  });

  it("numbers tiles and invents no names", () => {
    expect(replicaTiles(1, 2).tiles.map((x) => Object.keys(x).sort())).toEqual([["n", "ready"], ["n", "ready"]]);
  });

  it("clamps ready to desired and handles zero and junk", () => {
    expect(replicaTiles(5, 2)).toMatchObject({ ready: 2, desired: 2 });
    expect(replicaTiles(-1, 2).ready).toBe(0);
    expect(replicaTiles(0, 0).tiles).toEqual([]);
    expect(replicaTiles(Number.NaN, Number.NaN)).toMatchObject({ ready: 0, desired: 0 });
  });

  it("caps the drawn tiles and counts the rest", () => {
    const t = replicaTiles(40, 40);
    expect(t.tiles).toHaveLength(MAX_TILES);
    expect(t.hidden).toBe(40 - MAX_TILES);
  });
});
