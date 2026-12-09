import { useId } from "react";
import { View } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import type { GimbalGeometry } from "./gimbal-geometry";
import type { GimbalSim } from "./gimbal-motion";
import type { GimbalPalette } from "./gimbal-palette";

export interface GimbalCoreProps {
  sim: SharedValue<GimbalSim>;
  blink: SharedValue<number>;
  geometry: GimbalGeometry;
  palette: GimbalPalette;
}

/** The warm core in its socket, and the aperture that narrows with focus and blinks. */
export function GimbalCore({ sim, blink, geometry, palette }: GimbalCoreProps) {
  const gradientId = `gimbal-core-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const { size, centre, socketRadius, coreRadius, apertureRadius, gaze } = geometry;

  const apertureStyle = useAnimatedStyle(() => {
    const s = sim.get();
    return {
      transform: [{ translateX: s.gazeX * gaze }, { translateY: s.gazeY * gaze }, { scaleY: Math.max(0.08, s.open * (1 - 0.92 * blink.get())) }],
    };
  });

  const glint = apertureRadius * 0.3;

  return (
    <>
      <View
        style={{
          position: "absolute",
          left: centre - socketRadius,
          top: centre - socketRadius,
          width: socketRadius * 2,
          height: socketRadius * 2,
          borderRadius: socketRadius,
          backgroundColor: palette.body,
        }}
      />
      <Svg width={size} height={size} style={{ position: "absolute", left: 0, top: 0 }}>
        <Defs>
          {/* lit from the upper left, like the rings */}
          <RadialGradient id={gradientId} cx="38%" cy="32%" r="75%">
            <Stop offset="0" stopColor={palette.coreLight} />
            <Stop offset="0.5" stopColor={palette.core} />
            <Stop offset="1" stopColor={palette.coreDeep} />
          </RadialGradient>
        </Defs>
        <Circle cx={centre} cy={centre} r={coreRadius} fill={`url(#${gradientId})`} />
      </Svg>
      <Animated.View
        style={[
          {
            position: "absolute",
            left: centre - apertureRadius,
            top: centre - apertureRadius,
            width: apertureRadius * 2,
            height: apertureRadius * 2,
            borderRadius: apertureRadius,
            backgroundColor: palette.aperture,
          },
          apertureStyle,
        ]}>
        {geometry.layered ? (
          <View
            style={{
              position: "absolute",
              left: apertureRadius * 0.42,
              top: apertureRadius * 0.36,
              width: glint * 2,
              height: glint * 2,
              borderRadius: glint,
              backgroundColor: palette.coreLight,
              opacity: 0.85,
            }}
          />
        ) : null}
      </Animated.View>
    </>
  );
}
