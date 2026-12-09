/**
 * The sky, as data. Pure functions: no React, no platform imports, no
 * randomness that is not seeded — the same size always draws the same sky.
 *
 * Everything here is derived from the five sky tokens (`skyTop`, `skyMid`,
 * `skyHorizon`, `skyGlow`, `onSky`); intermediate colours are mixes of those,
 * so the sky cannot drift from the palette. Nothing is blue or violet.
 *
 * The ridge generator is the web landing's (`src/app/_landing/hero-ridges.ts`):
 * ridged value noise for sharp crests, a pointed summit under the zenith.
 */

export type SkyVariant = "full" | "band" | "panel";

export interface SkyPalette {
  /** night ink overhead */
  top: string;
  mid: string;
  /** the vermilion horizon */
  horizon: string;
  /** dawn peach at the very edge */
  glow: string;
  /** porcelain starlight */
  star: string;
}

/* --------------------------------- colour --------------------------------- */

type Rgb = readonly [number, number, number];

function channels(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Linear mix of two `#rrggbb` colours, returned as `#rrggbb` so mixes compose. */
export function mix(a: string, b: string, t: number): string {
  const ca = channels(a);
  const cb = channels(b);
  const out = ca.map((v, i) => Math.round(v + (cb[i] - v) * t));
  return `#${out.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** A `#rrggbb` colour at an alpha, for gradient stops that fade out. */
export function fade(hex: string, alpha: number): string {
  const [r, g, b] = channels(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

/* ---------------------------------- noise --------------------------------- */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth value noise over `cells` random lattice points across 0..1. */
function lattice(rand: () => number, cells: number): (u: number) => number {
  const values = Array.from({ length: cells + 2 }, () => rand());
  return (u: number) => {
    const x = Math.min(Math.max(u, 0), 1) * cells;
    const i = Math.floor(x);
    const f = x - i;
    const t = f * f * (3 - 2 * f);
    return values[i] + (values[i + 1] - values[i]) * t;
  };
}

/** Folds noise into sharp crests. */
const ridged = (n: number) => 1 - Math.abs(2 * n - 1);

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const n1 = (v: number) => Math.round(v * 10) / 10;
const n2 = (v: number) => Math.round(v * 100) / 100;

/* ---------------------------------- stars --------------------------------- */

/** Many stars of one colour and one opacity, as a single path of tiny discs. */
export interface StarLayer {
  d: string;
  color: string;
  opacity: number;
}

/** One of the few bright stars: a core with a soft round halo. */
export interface BrightStar {
  x: number;
  y: number;
  r: number;
  opacity: number;
  color: string;
}

/** A star that slowly breathes (opacity only). */
export interface Twinkler {
  x: number;
  y: number;
  size: number;
  opacity: number;
  /** ms */
  duration: number;
  /** ms */
  delay: number;
}

export interface StarFieldSpec {
  layers: StarLayer[];
  bright: BrightStar[];
  twinklers: Twinkler[];
}

export interface StarFieldOptions {
  seed?: number;
  /** stars per 1000 square points. Default 1.3 */
  density?: number;
  /** y (points) where the stars have faded out entirely. Default: the full height */
  floor?: number;
  /** a faint diagonal band of dust, as the Milky Way crosses the sky. Default false */
  dust?: boolean;
  /** how many stars breathe. Default 0 */
  twinkle?: number;
  /** keep the few bright stars right of this fraction of the width, clear of left-aligned text. Default 0 */
  brightFrom?: number;
  /** star colour and its warm variant */
  color: string;
  warm: string;
}

const OPACITY_STEPS = [0.16, 0.3, 0.46, 0.64, 0.86] as const;

const disc = (x: number, y: number, r: number) => `M${n1(x - r)} ${n1(y)}a${n2(r)} ${n2(r)} 0 1 0 ${n2(r * 2)} 0a${n2(r)} ${n2(r)} 0 1 0 ${n2(-r * 2)} 0`;

/**
 * A deterministic star field: dense overhead, thinning and dimming toward
 * `floor`. Hundreds of stars cost a handful of paths.
 */
export function starField(width: number, height: number, options: StarFieldOptions): StarFieldSpec {
  const { seed = 7, density = 1.3, dust = false, twinkle = 0, brightFrom = 0, color, warm } = options;
  const floor = Math.max(1, Math.min(options.floor ?? height, height));
  const rand = mulberry32(seed);
  const gaussian = () => {
    const u = 1 - rand();
    const v = rand();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const buckets = new Map<string, string[]>();
  const put = (x: number, y: number, r: number, opacity: number, tint: string) => {
    if (x < -r || x > width + r || y < -r || y > floor) return;
    // dimmer as it sinks toward the horizon, where the glow washes the sky out
    const depth = y / floor;
    const o = opacity * (1 - 0.94 * Math.pow(depth, 1.7));
    if (o < 0.07) return;
    const step = OPACITY_STEPS.findIndex((s, i) => o <= s || i === OPACITY_STEPS.length - 1);
    const key = `${tint}|${step}`;
    const list = buckets.get(key);
    if (list) list.push(disc(x, y, r));
    else buckets.set(key, [disc(x, y, r)]);
  };

  const count = clamp(Math.round(((width * floor) / 1000) * density), 36, 620);
  for (let i = 0; i < count; i++) {
    const x = rand() * width;
    const y = Math.pow(rand(), 1.45) * floor;
    const r = 0.34 + Math.pow(rand(), 3.4) * 0.8;
    put(x, y, r, 0.26 + rand() * 0.66, rand() < 0.16 ? warm : color);
  }

  if (dust) {
    // a soft band from lower-left to upper-right, a little above the middle of the sky
    const grains = Math.round(count * 0.9);
    for (let i = 0; i < grains; i++) {
      const along = rand() * 1.3 - 0.15;
      const off = gaussian() * floor * 0.055;
      const x = along * width + off * 0.35;
      const y = floor * (0.5 - along * 0.36) + off;
      put(x, y, 0.26 + rand() * 0.22, 0.14 + rand() * 0.3, color);
    }
  }

  const layers: StarLayer[] = [];
  for (const [key, discs] of buckets) {
    const [tint, step] = key.split("|");
    layers.push({ d: discs.join(""), color: tint, opacity: OPACITY_STEPS[Number(step)] });
  }

  const bright: BrightStar[] = [];
  const brightSpan = width * (1 - brightFrom);
  const brightCount = clamp(Math.round((brightSpan * floor) / 52000), brightFrom > 0 ? 1 : 2, 9);
  for (let i = 0; i < brightCount; i++) {
    // stratified across the width so the bright ones never clump
    const x = width * brightFrom + ((i + 0.15 + rand() * 0.7) / brightCount) * brightSpan;
    const y = (0.06 + Math.pow(rand(), 1.2) * 0.56) * floor;
    bright.push({ x: n1(x), y: n1(y), r: n2(0.9 + rand() * 0.55), opacity: n2(0.78 + rand() * 0.22), color: rand() < 0.3 ? warm : color });
  }

  const twinklers: Twinkler[] = [];
  for (let i = 0; i < twinkle; i++) {
    const x = ((i + 0.2 + rand() * 0.6) / twinkle) * width;
    const y = (0.08 + rand() * 0.5) * floor;
    twinklers.push({ x: n1(x), y: n1(y), size: rand() < 0.4 ? 2 : 1.5, opacity: n2(0.7 + rand() * 0.3), duration: Math.round(3400 + rand() * 3600), delay: Math.round(rand() * 2800) });
  }

  return { layers, bright, twinklers };
}

/* --------------------------------- ridges --------------------------------- */

interface RidgeSpec {
  seed: number;
  /** the crest's lowest line, points from the top */
  base: number;
  /** how far the crests rise above `base` */
  amplitude: number;
  /** the summit's extra height at `summitX`, and its half-width */
  peak: number;
  peakWidth: number;
  /** how much fine rock detail the crest carries */
  roughness: number;
}

export interface Ridge {
  id: "far" | "mid" | "near";
  /** closed silhouette down to the bottom edge */
  fill: string;
  /** the crest alone */
  crest: string;
  /** the body colour, and how far it sits below the lit rim */
  body: string;
  rim: number;
  /** rim light: nearest the summit → far along the ridge */
  light: readonly [string, string, string];
  lightRadius: number;
  /** valley haze colour and its strongest alpha (at the bottom edge) */
  haze: string;
  hazeAlpha: number;
  crestColor: string;
  crestAlpha: number;
  /** topmost point of this ridge */
  top: number;
}

/** Feature lengths of the four noise octaves, in points. */
const OCTAVES = [210, 76, 24, 8.5] as const;

function ridgeLine(width: number, height: number, summitX: number, spec: RidgeSpec): { fill: string; crest: string; summit: number; top: number } {
  const rand = mulberry32(spec.seed);
  const octaves = OCTAVES.map((length) => lattice(rand, Math.max(2, Math.round(width / length))));
  const step = width > 900 ? 4 : 2.5;
  const steps = Math.ceil(width / step);
  const points: string[] = [];
  let summit = spec.base;
  let top = spec.base;
  for (let s = 0; s <= steps; s++) {
    const u = s / steps;
    const x = u * width;
    const relief = ridged(octaves[0](u)) * 0.5 + ridged(octaves[1](u)) * 0.3 + octaves[2](u) * 0.14 * spec.roughness + octaves[3](u) * 0.06 * spec.roughness;
    const flank = Math.max(0, 1 - Math.abs(x - summitX) / spec.peakWidth);
    const y = spec.base - spec.amplitude * relief - spec.peak * Math.pow(flank, 1.7);
    if (Math.abs(x - summitX) <= step / 2) summit = y;
    if (y < top) top = y;
    points.push(`${n1(x)} ${n1(y)}`);
  }
  const crest = `M${points.join("L")}`;
  return { crest, fill: `${crest}L${n1(width)} ${n1(height + 2)}L0 ${n1(height + 2)}Z`, summit: n1(summit), top: n1(top) };
}

/* ---------------------------------- scene --------------------------------- */

export interface GradientStop {
  at: number;
  color: string;
}

/** A soft elliptical cloud of light: full colour at the centre, nothing at the rim. */
export interface Bloom {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** colour stops from the centre out: [offset 0..1, colour, alpha] */
  stops: readonly (readonly [number, string, number])[];
}

export interface Beacon {
  x: number;
  y: number;
  core: number;
  halo: number;
  /** the fine ray that rises from the summit toward the zenith */
  rayHeight: number;
  coreColor: string;
  haloColor: string;
}

export interface SkyScene {
  width: number;
  height: number;
  /** y of the horizon, points */
  horizonY: number;
  /** the vertical wash: ink → mid → vermilion → peach */
  gradient: GradientStop[];
  nebulae: Bloom[];
  /** the sun just under the horizon */
  glow: Bloom;
  stars: StarFieldSpec;
  /** far → near */
  ridges: Ridge[];
  beacon: Beacon | null;
}

export interface SkySceneOptions {
  variant: SkyVariant;
  /** 0 (top) .. 1 (bottom) */
  horizon: number;
  /** draw the ridge line. `full` draws three and a beacon; `band`/`panel` one low ridge */
  ridge: boolean;
  /** how many stars breathe (0 under reduced motion) */
  twinkle: number;
  palette: SkyPalette;
}

/** The vertical wash for a horizon at `h` (0..1). The warm part hugs the horizon so text overhead stays on ink. */
export function skyGradient(h: number, p: SkyPalette, tight: boolean): GradientStop[] {
  const below = 1 - h;
  const ember = (t: number) => mix(p.mid, p.horizon, t);
  const up = tight
    ? ([
        [0.4, mix(p.top, p.mid, 0.6)],
        [0.64, p.mid],
        [0.8, ember(0.08)],
        [0.9, ember(0.2)],
        [0.96, ember(0.34)],
      ] as const)
    : ([
        [0.36, mix(p.top, p.mid, 0.55)],
        [0.6, p.mid],
        [0.75, ember(0.11)],
        [0.86, ember(0.32)],
        [0.94, ember(0.66)],
      ] as const);
  const stops: GradientStop[] = [{ at: 0, color: p.top }];
  for (const [at, color] of up) stops.push({ at: n2(at * h) > 0 ? at * h : 0, color });
  if (tight) {
    // a slice of sky: the wash only smoulders; the bloom under the horizon carries the vermilion and the peach
    stops.push({ at: h, color: ember(0.5) });
    if (below > 0.005) stops.push({ at: 1, color: ember(0.78) });
    return stops;
  }
  stops.push({ at: h, color: p.horizon });
  if (below > 0.005) {
    stops.push({ at: h + below * 0.42, color: mix(p.horizon, p.glow, 0.42) });
    stops.push({ at: h + below * 0.76, color: mix(p.horizon, p.glow, 0.76) });
    stops.push({ at: 1, color: p.glow });
  }
  return stops;
}

/** Everything `SkyBackdrop` draws, for a container of `width` × `height` points. */
export function skyScene(width: number, height: number, options: SkySceneOptions): SkyScene {
  const { variant, palette: p, ridge, twinkle } = options;
  const full = variant === "full";
  const horizon = clamp(options.horizon, 0.3, 1);
  const horizonY = horizon * height;
  const warmStar = mix(p.star, p.glow, 0.7);

  const stars = starField(width, height, {
    seed: full ? 7 : variant === "band" ? 19 : 31,
    density: full ? 1.25 : 1.5,
    floor: horizonY * (full ? 0.97 : 0.94),
    dust: full,
    twinkle,
    brightFrom: full ? 0 : 0.58,
    color: p.star,
    warm: warmStar,
  });

  const nebulae: Bloom[] = full
    ? [
        { cx: width * 0.18, cy: horizonY * 0.4, rx: width * 0.62, ry: horizonY * 0.17, stops: [[0, p.horizon, 0.13], [0.55, p.horizon, 0.05], [1, p.horizon, 0]] },
        { cx: width * 0.86, cy: horizonY * 0.22, rx: width * 0.6, ry: horizonY * 0.15, stops: [[0, p.star, 0.055], [1, p.star, 0]] },
      ]
    : [];

  const glow: Bloom = full
    ? {
        cx: width / 2,
        cy: horizonY + (height - horizonY) * 0.2,
        rx: Math.max(width * 0.78, 220),
        ry: Math.min(height * 0.2, width * 0.62),
        stops: [[0, p.glow, 0.62], [0.3, mix(p.horizon, p.glow, 0.3), 0.3], [0.62, p.horizon, 0.09], [1, p.horizon, 0]],
      }
    : {
        cx: width / 2,
        cy: height + (height - horizonY) * 0.1,
        rx: Math.max(width * 0.7, 200),
        ry: Math.max((height - horizonY) * 2.2, height * 0.3),
        stops: [[0, p.glow, 1], [0.2, mix(p.horizon, p.glow, 0.62), 0.92], [0.42, p.horizon, 0.7], [0.68, p.horizon, 0.24], [1, p.horizon, 0]],
      };

  const ridges: Ridge[] = [];
  let beacon: Beacon | null = null;
  if (ridge) {
    const summitX = width / 2;
    // the ground between the horizon and the bottom edge sets the scale of the land
    const ground = Math.min(height - horizonY, width * 0.5);
    const lit = mix(p.horizon, p.glow, 0.55);
    if (full) {
      const far = ridgeLine(width, height, summitX, { seed: 11, base: horizonY + ground * 0.3, amplitude: ground * 0.5, peak: ground * 0.46, peakWidth: Math.min(width * 0.4, 230), roughness: 0.7 });
      const mid = ridgeLine(width, height, summitX, { seed: 23, base: horizonY + ground * 0.6, amplitude: ground * 0.42, peak: ground * 0.12, peakWidth: Math.min(width * 0.7, 420), roughness: 1 });
      const near = ridgeLine(width, height, summitX, { seed: 37, base: horizonY + ground * 0.9, amplitude: ground * 0.36, peak: 0, peakWidth: 1, roughness: 1.3 });
      const farBody = mix(p.mid, p.horizon, 0.12);
      const midBody = mix(p.top, farBody, 0.42);
      const nearBody = mix(p.top, p.mid, 0.2);
      ridges.push(
        { id: "far", ...far, body: farBody, rim: 2.4, light: [lit, mix(p.mid, p.horizon, 0.62), mix(p.mid, p.horizon, 0.26)], lightRadius: Math.max(width * 0.55, 200), haze: mix(p.horizon, p.glow, 0.3), hazeAlpha: 0.2, crestColor: p.glow, crestAlpha: 0.5 },
        { id: "mid", ...mid, body: midBody, rim: 2, light: [mix(farBody, lit, 0.36), mix(midBody, p.horizon, 0.2), midBody], lightRadius: Math.max(width * 0.8, 300), haze: mix(p.horizon, p.mid, 0.3), hazeAlpha: 0.16, crestColor: p.glow, crestAlpha: 0.18 },
        { id: "near", ...near, body: nearBody, rim: 1.6, light: [mix(nearBody, p.horizon, 0.16), mix(nearBody, p.horizon, 0.06), nearBody], lightRadius: Math.max(width * 0.8, 300), haze: p.mid, hazeAlpha: 0.2, crestColor: p.star, crestAlpha: 0.1 },
      );
      beacon = { x: summitX, y: far.summit, core: 1.5, halo: 20, rayHeight: Math.min(height * 0.1, 92), coreColor: mix(p.star, p.glow, 0.25), haloColor: lit };
    } else {
      const low = ridgeLine(width, height, summitX, { seed: 37, base: height - ground * 0.08, amplitude: ground * 0.62, peak: 0, peakWidth: 1, roughness: 1.1 });
      const body = mix(p.top, p.mid, 0.3);
      ridges.push({ id: "near", ...low, body, rim: 1.6, light: [mix(body, lit, 0.5), mix(body, p.horizon, 0.3), mix(body, p.horizon, 0.1)], lightRadius: Math.max(width * 0.7, 240), haze: p.mid, hazeAlpha: 0.1, crestColor: p.glow, crestAlpha: 0.32 });
    }
  }

  return { width, height, horizonY, gradient: skyGradient(horizon, p, !full), nebulae, glow, stars, ridges, beacon };
}
