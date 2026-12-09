/**
 * Pure mapping from what the health poll returns to what the Observe charts
 * draw. Nothing here invents a number: a service with no samples has no line,
 * and a service with fewer samples than the window has a shorter line.
 */

export interface LatencySample {
  at: string;
  ms: number;
}

export interface ChartPoint {
  /** ms since epoch */
  t: number;
  ms: number;
}

export const LATENCY_WINDOW_MS = 30 * 60 * 1000;

/** Samples inside the window, finite, oldest first. Anything malformed is dropped, never repaired. */
export function toPoints(
  samples: readonly LatencySample[] | undefined,
  now: number,
  windowMs: number = LATENCY_WINDOW_MS
): ChartPoint[] {
  if (!samples) return [];
  const from = now - windowMs;
  return samples
    .map((s) => ({ t: Date.parse(s.at), ms: s.ms }))
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.ms) && p.ms >= 0 && p.t >= from && p.t <= now)
    .sort((a, b) => a.t - b.t);
}

/** A round axis maximum at or above `max`, so ticks land on readable numbers. */
export function niceMax(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 20;
  /* every step divides by 4, so the four gridline gaps are equal whole numbers */
  const steps = [20, 40, 80, 100, 200, 400, 800, 1000];
  const hit = steps.find((s) => s >= max);
  if (hit) return hit;
  const mag = 10 ** Math.floor(Math.log10(max));
  return Math.ceil(max / mag) * mag;
}

export interface ChartSeriesInput {
  id: string;
  name: string;
  points: ChartPoint[];
}

export interface ChartLine {
  id: string;
  name: string;
  /** SVG polyline `points` attribute */
  path: string;
  /** the newest sample, where the end label sits */
  end: { x: number; y: number; ms: number };
  min: number;
  max: number;
  count: number;
}

export interface ChartModel {
  width: number;
  height: number;
  plot: { left: number; right: number; top: number; bottom: number };
  yMax: number;
  yTicks: { value: number; y: number }[];
  xTicks: { label: string; x: number }[];
  lines: ChartLine[];
  /** series that were asked for but had nothing to draw */
  empty: { id: string; name: string }[];
}

export interface ChartGeometry {
  width?: number;
  height?: number;
  now: number;
  windowMs?: number;
}

/** ms axis starting at 0, x axis spanning exactly the window ending now. */
export function buildChart(series: readonly ChartSeriesInput[], g: ChartGeometry): ChartModel {
  const width = g.width ?? 640;
  const height = g.height ?? 220;
  const windowMs = g.windowMs ?? LATENCY_WINDOW_MS;
  const plot = { left: 40, right: width - 56, top: 12, bottom: height - 28 };
  const all = series.flatMap((s) => s.points.map((p) => p.ms));
  const yMax = niceMax(all.length ? Math.max(...all) : 0);
  const x = (t: number) => plot.left + ((t - (g.now - windowMs)) / windowMs) * (plot.right - plot.left);
  const y = (ms: number) => plot.bottom - (ms / yMax) * (plot.bottom - plot.top);

  const lines: ChartLine[] = [];
  const empty: { id: string; name: string }[] = [];
  for (const s of series) {
    if (s.points.length === 0) {
      empty.push({ id: s.id, name: s.name });
      continue;
    }
    const last = s.points[s.points.length - 1];
    const values = s.points.map((p) => p.ms);
    lines.push({
      id: s.id,
      name: s.name,
      path: s.points.map((p) => `${x(p.t).toFixed(1)},${y(p.ms).toFixed(1)}`).join(" "),
      end: { x: x(last.t), y: y(last.ms), ms: last.ms },
      min: Math.min(...values),
      max: Math.max(...values),
      count: values.length,
    });
  }

  const yTicks = [0, 1, 2, 3, 4].map((i) => {
    const value = Math.round((yMax / 4) * i);
    return { value, y: y(value) };
  });
  const xTicks = [
    { label: "30 min ago", t: g.now - windowMs },
    { label: "20", t: g.now - (windowMs * 2) / 3 },
    { label: "10", t: g.now - windowMs / 3 },
    { label: "now", t: g.now },
  ].map((tick) => ({ label: tick.label, x: x(tick.t) }));

  return { width, height, plot, yMax, yTicks, xTicks, lines, empty };
}

/** Never more tiles than this are drawn; the rest are counted in words. */
export const MAX_TILES = 24;

export interface ReplicaTiles {
  tiles: { n: number; ready: boolean }[];
  /** replicas beyond MAX_TILES, not drawn */
  hidden: number;
  ready: number;
  desired: number;
}

/**
 * N-of-M tiles from the two numbers the health poll reports. There is no
 * per-replica data, so tiles are numbered, never named: the first `ready`
 * are ready and the rest are not — which is exactly what "ready of desired" says.
 */
export function replicaTiles(ready: number, desired: number): ReplicaTiles {
  const d = Math.max(0, Math.floor(Number.isFinite(desired) ? desired : 0));
  const r = Math.min(d, Math.max(0, Math.floor(Number.isFinite(ready) ? ready : 0)));
  const shown = Math.min(d, MAX_TILES);
  return {
    tiles: Array.from({ length: shown }, (_, i) => ({ n: i + 1, ready: i < r })),
    hidden: d - shown,
    ready: r,
    desired: d,
  };
}
