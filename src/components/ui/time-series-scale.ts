/**
 * Pure maths behind `TimeSeriesChart`: extents, "nice" ticks, linear scales and
 * SVG path strings. No React, no DOM — unit-tested in
 * tests/ui/redesign/time-series-scale.test.ts.
 */

/** One sample. `x` is any monotonic number (epoch ms, minutes, an index). */
export interface TimePoint {
  x: number;
  y: number;
}

export type Domain = readonly [number, number];

/** Min and max of the finite values, or `null` when there are none. */
export function extent(values: readonly number[]): Domain | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  return lo === Infinity ? null : [lo, hi];
}

/** A step of 1, 2, 2.5 or 5 × 10ⁿ close to `span / count`. */
export function niceStep(span: number, count: number): number {
  if (!(span > 0) || !(count > 0)) return 1;
  const raw = span / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / power;
  const nice = unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 2.5 ? 2.5 : unit <= 5 ? 5 : 10;
  return nice * power;
}

/** Rounds away float noise such as 0.30000000000000004. */
function clean(v: number): number {
  return Number.parseFloat(v.toPrecision(12));
}

/**
 * Evenly spaced round values covering `[min, max]` — the first tick ≤ min, the
 * last ≥ max. `count` is a target, not a promise. A flat domain gets one step
 * of headroom so a constant series still sits on a visible grid.
 */
export function niceTicks(min: number, max: number, count = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min > max) [min, max] = [max, min];
  if (min === max) {
    const pad = min === 0 ? 1 : Math.abs(min) * 0.5;
    if (min >= 0) {
      max = min + pad;
      min = Math.max(0, min - pad);
    } else {
      min -= pad;
      max += pad;
    }
  }
  const step = niceStep(max - min, Math.max(1, count));
  const start = Math.floor(clean(min / step)) * step;
  const end = Math.ceil(clean(max / step)) * step;
  const ticks: number[] = [];
  for (let v = start, i = 0; v <= end + step / 2 && i < 100; v += step, i++) ticks.push(clean(v));
  return ticks;
}

/** `[domain] → [range]`, linear. A zero-width domain maps to the range middle. */
export function linearScale(domain: Domain, range: Domain): (v: number) => number {
  const [d0, d1] = domain;
  const [r0, r1] = range;
  const span = d1 - d0;
  if (span === 0) return () => (r0 + r1) / 2;
  const k = (r1 - r0) / span;
  return (v) => r0 + (v - d0) * k;
}

/** Clamps `v` into `[lo, hi]`. */
export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function fmt(n: number): string {
  return String(Math.round(n * 100) / 100);
}

/** `M x y L x y …` through the points, skipping non-finite samples. */
export function linePath(
  points: readonly TimePoint[],
  sx: (v: number) => number,
  sy: (v: number) => number
): string {
  let d = "";
  for (const p of points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    d += `${d ? "L" : "M"}${fmt(sx(p.x))} ${fmt(sy(p.y))}`;
  }
  return d;
}

/** The line closed down to `baseline` (a y pixel), for a soft area fill. */
export function areaPath(
  points: readonly TimePoint[],
  sx: (v: number) => number,
  sy: (v: number) => number,
  baseline: number
): string {
  const finite = points.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));
  if (finite.length === 0) return "";
  const first = finite[0];
  const last = finite[finite.length - 1];
  return (
    `${linePath(finite, sx, sy)}` +
    `L${fmt(sx(last.x))} ${fmt(baseline)}L${fmt(sx(first.x))} ${fmt(baseline)}Z`
  );
}

export interface ChartScaleInput {
  data: readonly TimePoint[];
  projected?: readonly TimePoint[];
  /** extra y values the axis must include (a threshold) */
  include?: readonly number[];
  yDomain?: Domain;
  xDomain?: Domain;
  yTickCount?: number;
  width: number;
  height: number;
  padding: { top: number; right: number; bottom: number; left: number };
}

export interface ChartScale {
  x: (v: number) => number;
  y: (v: number) => number;
  xDomain: Domain;
  yDomain: Domain;
  yTicks: number[];
  plot: { left: number; right: number; top: number; bottom: number };
}

/**
 * Everything the chart needs to draw: domains (explicit, or from the data with
 * zero included for non-negative series), ticks and both scales.
 */
export function chartScale(input: ChartScaleInput): ChartScale {
  const all = [...input.data, ...(input.projected ?? [])];
  const plot = {
    left: input.padding.left,
    right: Math.max(input.padding.left + 1, input.width - input.padding.right),
    top: input.padding.top,
    bottom: Math.max(input.padding.top + 1, input.height - input.padding.bottom),
  };
  const xDomain = input.xDomain ?? extent(all.map((p) => p.x)) ?? [0, 1];
  let yTicks: number[];
  let yDomain: Domain;
  if (input.yDomain) {
    yDomain = input.yDomain;
    yTicks = niceTicks(yDomain[0], yDomain[1], input.yTickCount ?? 4).filter(
      (t) => t >= yDomain[0] - 1e-9 && t <= yDomain[1] + 1e-9
    );
  } else {
    const ys = extent([...all.map((p) => p.y), ...(input.include ?? [])]) ?? [0, 1];
    const lo = ys[0] >= 0 ? 0 : ys[0];
    yTicks = niceTicks(lo, ys[1], input.yTickCount ?? 4);
    yDomain = [yTicks[0], yTicks[yTicks.length - 1]];
  }
  return {
    x: linearScale(xDomain, [plot.left, plot.right]),
    y: linearScale(yDomain, [plot.bottom, plot.top]),
    xDomain,
    yDomain,
    yTicks,
    plot,
  };
}

/** Plain-language summary for the visually hidden description. */
export function describeSeries(
  data: readonly TimePoint[],
  formatX: (v: number) => string,
  formatY: (v: number) => string
): string {
  const finite = data.filter((p) => Number.isFinite(p.y));
  if (finite.length === 0) return "No data.";
  const first = finite[0];
  const last = finite[finite.length - 1];
  let lo = first;
  let hi = first;
  for (const p of finite) {
    if (p.y < lo.y) lo = p;
    if (p.y > hi.y) hi = p;
  }
  return (
    `${finite.length} samples from ${formatX(first.x)} to ${formatX(last.x)}. ` +
    `Starts at ${formatY(first.y)}, ends at ${formatY(last.y)}. ` +
    `Lowest ${formatY(lo.y)} at ${formatX(lo.x)}; highest ${formatY(hi.y)} at ${formatX(hi.x)}.`
  );
}
