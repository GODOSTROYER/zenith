/**
 * Deterministic randomness for the demo workspace. Everything the demo
 * invents (timings, log lines, metric noise) is a pure function of a string
 * key, so two reads of the same thing agree and nothing depends on Math.random.
 */

export function fnv1a(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const rngFor = (key: string): (() => number) => mulberry32(fnv1a(key));

/** An integer in [min, max], fixed by the key. */
export const jitter = (key: string, min: number, max: number): number => min + (fnv1a(key) % (max - min + 1));

/** A number in [0, 1), fixed by the key. */
export const unit = (key: string): number => rngFor(key)();

export const pick = <T,>(rng: () => number, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)] as T;

export const hex = (key: string, length = 8): string => fnv1a(key).toString(16).padStart(8, "0").slice(0, length);
