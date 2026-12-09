import { hit, space, type } from "@/theme/tokens";

import type { MapMetrics } from "./layout";

/** Tiles follow the system text size, but only this far: past it the diagram stops fitting a phone. */
export const MAX_FONT_SCALE = 1.3;

/** Zoom range of the canvas. */
export const MIN_ZOOM = 0.6;
export const MAX_ZOOM = 2;

/** JetBrains Mono advances 0.6em per glyph; edge labels reserve their room from it. */
const MONO_ADVANCE = 0.6;

/** The proposed rail: 3px of vermilion on the left edge, the same mark `Surface proposed` carries. */
export const RAIL = space.xs - 1;

/** The node icon inside a tile. */
export const TILE_ICON = space.xl + space.xs;

/**
 * The map's measurements, derived from the theme's 4-pt grid and type scale so
 * the layout engine itself stays free of the theme.
 */
export function mapMetrics(fontScale: number): MapMetrics {
  const scale = Math.min(MAX_FONT_SCALE, Math.max(1, fontScale));
  const scaled = (value: number) => Math.round(value * scale);
  // A route's host sits beside its icon; a service or resource gives its name a line of its own,
  // because two-up on a phone there is no room for "process-worker" next to anything.
  const inline = scaled(space.md + TILE_ICON + space.xs + type.meta.lineHeight + space.md);
  const stacked = scaled(space.md + TILE_ICON + space.sm + type.bodyStrong.lineHeight + space.hair + type.meta.lineHeight + space.md);
  return {
    margin: space.gutter,
    top: space.lg,
    bottom: space.xxxl,
    columnGap: space.xl,
    rowGap: space.xxxl,
    tierGap: space.xxxl,
    captionHeight: scaled(type.label.lineHeight),
    captionGap: space.sm,
    tile: {
      route: { min: space.huge * 4, max: space.huge * 6, height: inline, maxColumns: 3 },
      service: { min: hit * 3, max: space.huge * 4, height: stacked, maxColumns: 4 },
      resource: { min: hit * 3, max: space.huge * 4, height: stacked, maxColumns: 4 },
    },
    port: space.md,
    lane: space.sm,
    track: space.md,
    radius: space.md,
    clearance: space.xs,
    stub: space.sm,
    dip: space.gutter,
    label: { char: Math.ceil(type.monoSmall.fontSize * MONO_ADVANCE * scale), pad: space.sm - space.hair, height: scaled(type.monoSmall.lineHeight + space.hair) },
  };
}
