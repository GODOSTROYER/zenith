/**
 * Geometry shared by the charts: measuring, domains, scales, paths, thinning.
 * Everything here is total — empty input, a single point and a flat series all
 * produce finite numbers, never NaN or Infinity.
 */
import { useState } from "react";
import type { LayoutChangeEvent } from "react-native";

import { compact } from "@/lib/format";

/** Default value formatter for axis, bar and scrub labels. */
export const defaultFormatValue = (value: number): string => compact(value);

/** Advance width of one mono glyph relative to its font size (JetBrains Mono). */
export const MONO_ADVANCE = 0.6;
/** Average advance of the UI face — only used to decide when to thin labels. */
export const UI_ADVANCE = 0.56;

export interface Measured {
  /** 0 until the first layout pass */
  width: number;
  height: number;
  onLayout: (event: LayoutChangeEvent) => void;
}

/** Container size from `onLayout`, rounded to whole points. Charts render nothing until `width > 0`. */
export function useMeasure(): Measured {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = (event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    const height = Math.round(event.nativeEvent.layout.height);
    setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  };
  return { width: size.width, height: size.height, onLayout };
}

export const clamp = (value: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, value));

/** 0..1 share of `value` in `max`; 0 for a non-positive or non-finite max. */
export function ratio(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return clamp(value / max, 0, 1);
}

/** Rounds path coordinates to 2 decimals — shorter strings, no sub-pixel noise. */
const r2 = (n: number): number => Math.round(n * 100) / 100;

/** Drops floating-point residue from tick arithmetic (0.30000000000000004 → 0.3). */
const tidy = (n: number): number => Number(n.toPrecision(12));

export interface Domain {
  min: number;
  max: number;
}

/** Min/max of the finite values; `{0, 0}` when there are none. */
export function extent(values: readonly number[]): Domain {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (min === Infinity) return { min: 0, max: 0 };
  return { min, max };
}

/**
 * A domain that always has room: a flat series is padded so its line sits
 * mid-plot instead of dividing by zero.
 */
export function paddedDomain(values: readonly number[]): Domain {
  const { min, max } = extent(values);
  if (max - min > Number.EPSILON * Math.max(1, Math.abs(max))) return { min, max };
  const pad = Math.abs(max) > 0 ? Math.abs(max) * 0.5 : 1;
  return { min: min >= 0 ? Math.max(0, min - pad) : min - pad, max: max + pad };
}

/** Step mantissas that still read as round on a three-rule axis (0 / 75 / 150). */
const NICE = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10];

function niceStep(raw: number): number {
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const frac = raw / pow;
  const nice = NICE.find((n) => n >= frac - 1e-9) ?? 10;
  return tidy(nice * pow);
}

/**
 * Three round tick values (bottom, middle, top) that enclose the data, so the
 * grid rules read 0 / 50 / 100 rather than 13.7 / 48.2 / 82.7.
 */
export function niceTicks(domain: Domain): [number, number, number] {
  const { min, max } = domain;
  let step = niceStep((max - min) / 2);
  let lo = tidy(Math.floor(min / step + 1e-9) * step);
  for (let guard = 0; guard < 12 && lo + 2 * step < max - step * 1e-9; guard += 1) {
    step = niceStep(step * 1.01);
    lo = tidy(Math.floor(min / step + 1e-9) * step);
  }
  return [lo, tidy(lo + step), tidy(lo + 2 * step)];
}

/** Linear map from a domain to a pixel range; a zero-width domain maps to the range midpoint. */
export function scaleLinear(d0: number, d1: number, r0: number, r1: number): (value: number) => number {
  const span = d1 - d0;
  if (!Number.isFinite(span) || span === 0) return () => (r0 + r1) / 2;
  return (value) => r0 + ((value - d0) / span) * (r1 - r0);
}

/** Evenly spaced x positions across [left, right]; a single point sits at the right (latest) edge. */
export function spreadX(count: number, left: number, right: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [right];
  const step = (right - left) / (count - 1);
  return Array.from({ length: count }, (_, i) => left + i * step);
}

/**
 * Monotone cubic through the points (Fritsch–Butland tangents): smooth, but it
 * never overshoots a value the data did not reach. Needs at least two points.
 */
export function linePath(xs: readonly number[], ys: readonly number[]): string {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return "";
  let d = `M${r2(xs[0])},${r2(ys[0])}`;
  if (n === 2) return `${d}L${r2(xs[1])},${r2(ys[1])}`;

  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i += 1) {
    const run = xs[i + 1] - xs[i];
    dx.push(run);
    slope.push(run === 0 ? 0 : (ys[i + 1] - ys[i]) / run);
  }
  const tangent: number[] = [slope[0]];
  for (let i = 1; i < n - 1; i += 1) {
    const a = slope[i - 1];
    const b = slope[i];
    if (a * b <= 0) {
      tangent.push(0);
    } else {
      const w = dx[i - 1] + dx[i];
      tangent.push((3 * w) / ((w + dx[i]) / a + (w + dx[i - 1]) / b));
    }
  }
  tangent.push(slope[n - 2]);

  for (let i = 0; i < n - 1; i += 1) {
    const third = dx[i] / 3;
    d += `C${r2(xs[i] + third)},${r2(ys[i] + tangent[i] * third)} ${r2(xs[i + 1] - third)},${r2(ys[i + 1] - tangent[i + 1] * third)} ${r2(xs[i + 1])},${r2(ys[i + 1])}`;
  }
  return d;
}

/** Closes a line path down to `baseline` for the soft area fill. */
export function areaPath(line: string, xFirst: number, xLast: number, baseline: number): string {
  if (!line) return "";
  return `${line}L${r2(xLast)},${r2(baseline)}L${r2(xFirst)},${r2(baseline)}Z`;
}

/** A bar with a rounded data-end and a square end on the baseline. `y1` is the data end. */
export function barPath(x: number, width: number, baseline: number, y1: number, radius: number): string {
  const height = Math.abs(baseline - y1);
  const r = Math.max(0, Math.min(radius, width / 2, height));
  const dir = y1 <= baseline ? 1 : -1;
  const x2 = x + width;
  return `M${r2(x)},${r2(baseline)}L${r2(x)},${r2(y1 + dir * r)}Q${r2(x)},${r2(y1)} ${r2(x + r)},${r2(y1)}L${r2(x2 - r)},${r2(y1)}Q${r2(x2)},${r2(y1)} ${r2(x2)},${r2(y1 + dir * r)}L${r2(x2)},${r2(baseline)}Z`;
}

/**
 * Largest-triangle-three-buckets: picks at most `limit` indices that keep the
 * visual shape (spikes survive) when a series has more points than pixels.
 * Returns real data indices — nothing is averaged or invented.
 */
export function thinIndices(values: readonly number[], limit: number): number[] {
  const n = values.length;
  if (limit < 3 || n <= limit) return Array.from({ length: n }, (_, i) => i);
  const picked = [0];
  const bucket = (n - 2) / (limit - 2);
  let anchor = 0;
  for (let b = 0; b < limit - 2; b += 1) {
    const start = Math.floor(b * bucket) + 1;
    const end = Math.min(n - 1, Math.floor((b + 1) * bucket) + 1);
    const nextEnd = Math.min(n, Math.floor((b + 2) * bucket) + 1);
    let avgX = 0;
    let avgY = 0;
    const span = Math.max(1, nextEnd - end);
    for (let i = end; i < nextEnd; i += 1) {
      avgX += i;
      avgY += values[i];
    }
    avgX /= span;
    avgY /= span;
    let best = start;
    let bestArea = -1;
    for (let i = start; i < end; i += 1) {
      const area = Math.abs((anchor - avgX) * (values[i] - values[anchor]) - (anchor - i) * (avgY - values[anchor]));
      if (area > bestArea) {
        bestArea = area;
        best = i;
      }
    }
    picked.push(best);
    anchor = best;
  }
  picked.push(n - 1);
  return picked;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad2 = (n: number): string => String(n).padStart(2, "0");
const looksLikeTimestamp = (t: string): boolean => /^\d{4}-\d{2}-\d{2}/.test(t) && Number.isFinite(Date.parse(t));

/**
 * Time labels for a series whose `t` is an ISO timestamp: clock time when the
 * window is within a day and a half, dates beyond that. Any other string
 * (already a label) passes through untouched.
 */
export function timeLabels(first: string | undefined, last: string | undefined): { axis: (t: string) => string; detail: (t: string) => string } {
  if (!first || !last || !looksLikeTimestamp(first) || !looksLikeTimestamp(last)) {
    return { axis: (t) => t, detail: (t) => t };
  }
  const longWindow = Math.abs(Date.parse(last) - Date.parse(first)) > 36 * 3_600_000;
  const time = (d: Date) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const day = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  const safe = (t: string, format: (d: Date) => string) => {
    const ms = Date.parse(t);
    return Number.isFinite(ms) ? format(new Date(ms)) : t;
  };
  return {
    axis: (t) => safe(t, longWindow ? day : time),
    detail: (t) => safe(t, longWindow ? (d) => `${day(d)} ${time(d)}` : time),
  };
}
