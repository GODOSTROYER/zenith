/**
 * Deterministic example-data helpers shared by every stub domain.
 *
 * Rules: no `Math.random`, no `Date.now()`. Randomness is seeded from the
 * stub id and its arguments (FNV-1a, the product's one hash), and time comes
 * from a `now` argument that defaults to `EXAMPLE_NOW` — the moment the design
 * is drawn at (15 Dec 2026, 09:57 UTC, Atlas on Production).
 */
import { fnv1a } from "@/lib/domain/hash";

/** The design's clock: "Production · 09:57 UTC", "15 Dec 2026". */
export const EXAMPLE_NOW = "2026-12-15T09:57:00.000Z";

/** Optional clock every time-aware stub accepts. Pass a stable value (not a fresh Date each render). */
export interface ExampleClock {
  /** ISO timestamp the example data is relative to; defaults to `EXAMPLE_NOW` */
  now?: string;
}

/** JSON with sorted keys, so equal arguments give equal seeds whatever their key order. */
export function stableKey(value: unknown): string {
  return JSON.stringify(sortKeys(value)) ?? "undefined";
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.keys(value as object)
        .sort()
        .map((k) => [k, sortKeys((value as Record<string, unknown>)[k])])
    );
  return value;
}

export interface Rng {
  /** [0, 1) */
  next(): number;
  /** integer in [min, max] */
  int(min: number, max: number): number;
  /** number in [min, max) rounded to `dp` decimals */
  float(min: number, max: number, dp?: number): number;
  pick<T>(items: readonly T[]): T;
  chance(p: number): boolean;
}

/** mulberry32 seeded from the FNV-1a hash of the parts. */
export function seeded(...parts: unknown[]): Rng {
  let state = fnv1a(stableKey(parts)) || 1;
  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    float: (min, max, dp = 1) => round(min + next() * (max - min), dp),
    pick: (items) => items[Math.floor(next() * items.length) % items.length] as (typeof items)[number],
    chance: (p) => next() < p,
  };
}

export function round(n: number, dp = 0): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

/** `iso` shifted by `minutes` (negative = earlier). */
export function shiftMinutes(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

export const minutesAgo = (now: string | undefined, minutes: number): string => shiftMinutes(now ?? EXAMPLE_NOW, -minutes);
export const daysAgo = (now: string | undefined, days: number): string => shiftMinutes(now ?? EXAMPLE_NOW, -days * 1440);

/** The 7-hex-digit commit id the design shows ("b9a421e"), stable for its parts. */
export function exampleSha(...parts: unknown[]): string {
  const r = seeded("sha", ...parts);
  return (r.int(0, 0xfffffff) >>> 0).toString(16).padStart(7, "0").slice(0, 7);
}

/** A stable example id: "<prefix>-<8 hex>" from the parts. */
export function exampleId(prefix: string, ...parts: unknown[]): string {
  return `${prefix}-${fnv1a(stableKey(parts)).toString(16).padStart(8, "0")}`;
}

/** Lower-case, non-alphanumerics collapsed: "PostgreSQL" → "postgresql", "web-1" → "web1". */
export const nameKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, "");
