import { useId } from "react";
import Svg, { Circle, Defs, Path, RadialGradient, Stop } from "react-native-svg";

import { useTheme } from "@/theme";

import { mix, starField } from "./sky-geometry";

export interface StarFieldProps {
  width: number;
  height: number;
  /** a different seed is a different sky; the same seed always draws the same one. Default 7 */
  seed?: number;
  /** stars per 1000 square points. Default 1.3 */
  density?: number;
  /** y (points) by which the stars have faded out. Default: the full height */
  floor?: number;
  /** add the faint diagonal band of dust */
  dust?: boolean;
}

/**
 * A still, deterministic star field for an ink ground: dense overhead, thinning
 * toward `floor`, a few bright stars with a soft halo. `SkyBackdrop` already
 * draws its own; use this only for a starry surface that is not a sky gradient.
 */
export function StarField({ width, height, seed, density, floor, dust }: StarFieldProps) {
  const t = useTheme();
  const halo = `stars-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  if (width <= 0 || height <= 0) return null;
  const stars = starField(width, height, { seed, density, floor, dust, color: t.c.onSky, warm: mix(t.c.onSky, t.c.skyGlow, 0.7) });
  return (
    <Svg width={width} height={height} style={{ pointerEvents: "none" }}>
      <Defs>
        <RadialGradient id={halo} cx="50%" cy="50%" r="50%">
          <Stop offset={0} stopColor={t.c.onSky} stopOpacity={0.5} />
          <Stop offset={0.35} stopColor={t.c.onSky} stopOpacity={0.14} />
          <Stop offset={1} stopColor={t.c.onSky} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      {stars.layers.map((layer) => (
        <Path key={`${layer.color}-${layer.opacity}`} d={layer.d} fill={layer.color} fillOpacity={layer.opacity} />
      ))}
      {stars.bright.map((star) => (
        <Circle key={`halo-${star.x}-${star.y}`} cx={star.x} cy={star.y} r={star.r * 6} fill={`url(#${halo})`} opacity={star.opacity} />
      ))}
      {stars.bright.map((star) => (
        <Circle key={`core-${star.x}-${star.y}`} cx={star.x} cy={star.y} r={star.r} fill={star.color} fillOpacity={star.opacity} />
      ))}
    </Svg>
  );
}
