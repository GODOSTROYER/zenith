import { useId } from "react";
import { StyleSheet, View } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient, Stop } from "react-native-svg";

import type { GimbalGeometry } from "./gimbal-geometry";
import { degrees, type GimbalSim } from "./gimbal-motion";
import type { GimbalPalette } from "./gimbal-palette";

export interface GimbalRingProps {
  sim: SharedValue<GimbalSim>;
  /** 0 inner · 1 middle · 2 outer */
  index: number;
  geometry: GimbalGeometry;
  palette: GimbalPalette;
  /** the state colour, carried by the ring's inlay */
  accent: string;
  /** draw only the near half — the part that passes in front of the core */
  front?: boolean;
}

/**
 * One ring: a circle drawn flat, tilted with scaleY and turned with rotate, so
 * it reads as a ring in space. The stroke thins where the band turns edge-on
 * and shades from the far edge to the near one. An inlay rides the ring so its
 * turning stays legible.
 */
export function GimbalRing({ sim, index, geometry, palette, accent, front = false }: GimbalRingProps) {
  const gradientId = `gimbal-ring-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const { size, centre } = geometry;
  const radius = geometry.ringRadius[index];
  const stroke = geometry.ringStroke[index];
  const [offsetX, offsetY] = geometry.ringOffset[index];

  const ringStyle = useAnimatedStyle(() => {
    const s = sim.get();
    return {
      transform: [{ translateX: s.sep * offsetX }, { translateY: s.sep * offsetY }, { rotate: degrees(s.rot[index]) }, { scaleY: s.tilt[index] }],
    };
  });
  const inlayStyle = useAnimatedStyle(() => ({ transform: [{ rotate: degrees(sim.get().spin[index]) }] }));

  const inlayWidth = Math.max(2, stroke * 1.5);
  const inlayLength = Math.max(inlayWidth * 1.6, 2 * radius * Math.sin((9 * Math.PI) / 180));

  const art = (
    <>
      <Svg width={size} height={size}>
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0" stopColor={palette.ringDeep} />
            <Stop offset="0.55" stopColor={palette.ring} />
            <Stop offset="1" stopColor={palette.ringLight} />
          </LinearGradient>
        </Defs>
        <Circle cx={centre} cy={centre} r={radius} fill="none" stroke={`url(#${gradientId})`} strokeWidth={stroke} />
      </Svg>
      <Animated.View style={[StyleSheet.absoluteFill, inlayStyle]}>
        <View
          style={{
            position: "absolute",
            left: centre + radius - inlayWidth / 2,
            top: centre - inlayLength / 2,
            width: inlayWidth,
            height: inlayLength,
            borderRadius: inlayWidth / 2,
            backgroundColor: accent,
          }}
        />
      </Animated.View>
    </>
  );

  return (
    <Animated.View style={[StyleSheet.absoluteFill, ringStyle]}>
      {front ? (
        // The near half is the lower half before the ring is turned; the clip turns with it.
        <View style={{ position: "absolute", left: 0, top: centre, width: size, height: centre, overflow: "hidden" }}>
          <View style={{ position: "absolute", left: 0, top: -centre, width: size, height: size }}>{art}</View>
        </View>
      ) : (
        art
      )}
    </Animated.View>
  );
}
