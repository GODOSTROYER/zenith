import { LinearGradient } from "expo-linear-gradient";
import { Fragment, useId, useMemo, useState, type ReactNode } from "react";
import { StyleSheet, View, type ColorValue, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import Animated, { FadeIn, useReducedMotion } from "react-native-reanimated";
import Svg, { Circle, Defs, Ellipse, LinearGradient as SvgLinearGradient, Path, RadialGradient, Rect, Stop } from "react-native-svg";

import { ease, useTheme } from "@/theme";

import { skyGradient, skyScene, type Bloom, type SkyPalette, type SkyScene } from "./sky-geometry";

export interface SkyBackdropProps {
  children?: ReactNode;
  /** full = welcome (stars, nebula, ridges, beacon) · band = a header slice · panel = a rounded card (the Live panel) */
  variant?: "full" | "band" | "panel";
  /** where the horizon glow sits, 0 (top) .. 1 (bottom). Default 0.82 */
  horizon?: number;
  /**
   * Draw the land under the horizon. `full` draws three ridges and the beacon;
   * `band` and `panel` draw one low ridge. Default true. With `false` the sky
   * runs to peach at the bottom edge.
   */
  ridge?: boolean;
  style?: StyleProp<ViewStyle>;
}

const DEFAULT_HORIZON = 0.82;
/** How many stars breathe on the full sky. Opacity only, and none under reduced motion. */
const TWINKLERS = 6;
const BREATHE = { "0%": { opacity: 1 }, "50%": { opacity: 0.18 }, "100%": { opacity: 1 } };

type Stops = readonly [ColorValue, ColorValue, ...ColorValue[]];
type Locations = readonly [number, number, ...number[]];

/**
 * The night sky at its zenith: ink → vermilion horizon → peach. Same in every
 * theme. Text on it uses tone `onSky`. It fills whatever box it is given
 * (`full` takes `flex: 1`), draws itself to that size, and renders children on top.
 *
 * Only at moments of arrival: Welcome, the Overview status band, the "Live." panel.
 */
export function SkyBackdrop({ children, variant = "band", horizon = DEFAULT_HORIZON, ridge = true, style }: SkyBackdropProps) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);

  const full = variant === "full";
  const { skyTop, skyMid, skyHorizon, skyGlow, onSky } = t.c;
  const palette = useMemo<SkyPalette>(() => ({ top: skyTop, mid: skyMid, horizon: skyHorizon, glow: skyGlow, star: onSky }), [skyTop, skyMid, skyHorizon, skyGlow, onSky]);

  // The wash needs no measurement, so the sky is never blank; the detail follows the first layout.
  const wash = useMemo(() => skyGradient(Math.min(1, Math.max(0.3, horizon)), palette, !full), [horizon, palette, full]);
  const width = size?.width ?? 0;
  const height = size?.height ?? 0;
  const scene = useMemo(
    () => (width > 0 && height > 0 ? skyScene(width, height, { variant, horizon, ridge, twinkle: full ? TWINKLERS : 0, palette }) : null),
    [width, height, variant, horizon, ridge, full, palette],
  );

  const onLayout = (event: LayoutChangeEvent) => {
    const next = { width: Math.round(event.nativeEvent.layout.width), height: Math.round(event.nativeEvent.layout.height) };
    setSize((current) => (current && current.width === next.width && current.height === next.height ? current : next));
  };

  return (
    <View
      onLayout={onLayout}
      style={[{ backgroundColor: skyTop, overflow: "hidden" }, variant === "panel" && { borderRadius: t.radius.card, borderCurve: "continuous" }, full && { flex: 1 }, style]}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={styles.art}>
        <LinearGradient colors={wash.map((stop) => stop.color) as unknown as Stops} locations={wash.map((stop) => stop.at) as unknown as Locations} style={StyleSheet.absoluteFill} />
        {scene ? (
          <Animated.View key={`${scene.width}x${scene.height}`} entering={FadeIn.duration(t.duration.slow).easing(ease.out)} style={StyleSheet.absoluteFill}>
            <SkyArt scene={scene} uid={uid} palette={palette} />
            {scene.stars.twinklers.map((star) => (
              <Animated.View
                key={`${star.x}-${star.y}`}
                style={[
                  { position: "absolute", left: star.x - star.size / 2, top: star.y - star.size / 2, width: star.size, height: star.size, borderRadius: star.size / 2, backgroundColor: onSky, opacity: star.opacity },
                  !reduced && { animationName: BREATHE, animationDuration: star.duration, animationDelay: star.delay, animationIterationCount: "infinite", animationTimingFunction: ease.cssInOut },
                ]}
              />
            ))}
          </Animated.View>
        ) : null}
      </View>
      {children}
    </View>
  );
}

/** A `Bloom` as an ellipse filled with its own radial gradient. */
function BloomDef({ id, bloom }: { id: string; bloom: Bloom }) {
  return (
    <RadialGradient id={id} cx="50%" cy="50%" r="50%">
      {bloom.stops.map(([offset, color, alpha]) => (
        <Stop key={offset} offset={offset} stopColor={color} stopOpacity={alpha} />
      ))}
    </RadialGradient>
  );
}

/** Everything above the wash, in one drawing: nebula, the glow under the horizon, stars, ridges, beacon. */
function SkyArt({ scene, uid, palette }: { scene: SkyScene; uid: string; palette: SkyPalette }) {
  const { width, height, stars, ridges, beacon, glow, nebulae } = scene;
  const id = (name: string) => `sky-${uid}-${name}`;
  const url = (name: string) => `url(#${id(name)})`;
  return (
    <Svg width={width} height={height}>
      <Defs>
        {nebulae.map((bloom, index) => (
          <BloomDef key={index} id={id(`nebula-${index}`)} bloom={bloom} />
        ))}
        <BloomDef id={id("glow")} bloom={glow} />
        <RadialGradient id={id("halo")} cx="50%" cy="50%" r="50%">
          <Stop offset={0} stopColor={palette.star} stopOpacity={0.5} />
          <Stop offset={0.35} stopColor={palette.star} stopOpacity={0.14} />
          <Stop offset={1} stopColor={palette.star} stopOpacity={0} />
        </RadialGradient>
        {ridges.map((ridge) => (
          <Fragment key={ridge.id}>
            <RadialGradient id={id(`light-${ridge.id}`)} gradientUnits="userSpaceOnUse" cx={beacon ? beacon.x : width / 2} cy={beacon ? beacon.y : ridge.top} r={ridge.lightRadius}>
              <Stop offset={0} stopColor={ridge.light[0]} />
              <Stop offset={0.4} stopColor={ridge.light[1]} />
              <Stop offset={1} stopColor={ridge.light[2]} />
            </RadialGradient>
            <SvgLinearGradient id={id(`haze-${ridge.id}`)} gradientUnits="userSpaceOnUse" x1={0} y1={ridge.top} x2={0} y2={height}>
              <Stop offset={0} stopColor={ridge.haze} stopOpacity={0} />
              <Stop offset={1} stopColor={ridge.haze} stopOpacity={ridge.hazeAlpha} />
            </SvgLinearGradient>
          </Fragment>
        ))}
        {beacon ? (
          <>
            <SvgLinearGradient id={id("ray")} gradientUnits="userSpaceOnUse" x1={0} y1={beacon.y} x2={0} y2={beacon.y - beacon.rayHeight}>
              <Stop offset={0} stopColor={beacon.coreColor} stopOpacity={0.7} />
              <Stop offset={0.5} stopColor={beacon.haloColor} stopOpacity={0.22} />
              <Stop offset={1} stopColor={beacon.haloColor} stopOpacity={0} />
            </SvgLinearGradient>
            <RadialGradient id={id("beacon")} cx="50%" cy="50%" r="50%">
              <Stop offset={0} stopColor={palette.glow} stopOpacity={0.9} />
              <Stop offset={0.22} stopColor={beacon.haloColor} stopOpacity={0.42} />
              <Stop offset={0.6} stopColor={palette.horizon} stopOpacity={0.12} />
              <Stop offset={1} stopColor={palette.horizon} stopOpacity={0} />
            </RadialGradient>
          </>
        ) : null}
      </Defs>

      {nebulae.map((bloom, index) => (
        <Ellipse key={index} cx={bloom.cx} cy={bloom.cy} rx={bloom.rx} ry={bloom.ry} fill={url(`nebula-${index}`)} />
      ))}
      <Ellipse cx={glow.cx} cy={glow.cy} rx={glow.rx} ry={glow.ry} fill={url("glow")} />

      {stars.layers.map((layer) => (
        <Path key={`${layer.color}-${layer.opacity}`} d={layer.d} fill={layer.color} fillOpacity={layer.opacity} />
      ))}
      {stars.bright.map((star) => (
        <Circle key={`halo-${star.x}-${star.y}`} cx={star.x} cy={star.y} r={star.r * 6} fill={url("halo")} opacity={star.opacity} />
      ))}
      {stars.bright.map((star) => (
        <Circle key={`core-${star.x}-${star.y}`} cx={star.x} cy={star.y} r={star.r} fill={star.color} fillOpacity={star.opacity} />
      ))}

      {ridges.map((ridge, index) => (
        <Fragment key={ridge.id}>
          {/* the ray rises from behind the summit */}
          {index === 0 && beacon ? <Rect x={beacon.x - 0.5} y={beacon.y - beacon.rayHeight} width={1} height={beacon.rayHeight} fill={url("ray")} /> : null}
          {/* lit silhouette, then the body a hair lower so only the rim keeps the light, then valley haze and the crest hairline */}
          <Path d={ridge.fill} fill={url(`light-${ridge.id}`)} />
          <Path d={ridge.fill} fill={ridge.body} transform={`translate(0, ${ridge.rim})`} />
          <Path d={ridge.fill} fill={url(`haze-${ridge.id}`)} />
          <Path d={ridge.crest} fill="none" stroke={ridge.crestColor} strokeOpacity={ridge.crestAlpha} strokeWidth={0.75} />
          {index === 0 && beacon ? (
            <>
              <Circle cx={beacon.x} cy={beacon.y} r={beacon.halo} fill={url("beacon")} />
              <Circle cx={beacon.x} cy={beacon.y - 0.5} r={beacon.core} fill={beacon.coreColor} />
            </>
          ) : null}
        </Fragment>
      ))}
    </Svg>
  );
}

const styles = StyleSheet.create({
  art: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, pointerEvents: "none" },
});
