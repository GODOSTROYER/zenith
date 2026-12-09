import { useId, useState } from "react";
import { StyleSheet } from "react-native";
import Animated, { useAnimatedStyle, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { ease } from "@/theme";

import type { GimbalGeometry } from "./gimbal-geometry";
import type { GimbalSim } from "./gimbal-motion";

export interface GimbalGlowProps {
  sim: SharedValue<GimbalSim>;
  ack: SharedValue<number>;
  geometry: GimbalGeometry;
  /** the state colour */
  accent: string;
  /** peak opacity of the light at the centre, 0…1 */
  strength: number;
}

interface Light {
  accent: string;
  strength: number;
}

/** A soft field of the state colour that fades out before the edge of the box. */
function GlowDisc({ size, accent, strength }: Light & { size: number }) {
  const gradientId = `gimbal-glow-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id={gradientId} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={accent} stopOpacity={strength} />
          <Stop offset="0.42" stopColor={accent} stopOpacity={strength * 0.5} />
          <Stop offset="0.76" stopColor={accent} stopOpacity={strength * 0.12} />
          <Stop offset="1" stopColor={accent} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Circle cx={size / 2} cy={size / 2} r={size / 2} fill={`url(#${gradientId})`} />
    </Svg>
  );
}

/**
 * The outer light that names the state by colour, and Verified's single
 * acknowledgement. Planning breathes; every other state is steady. A change of
 * state cross-fades two fixed layers, so only opacity ever animates.
 */
export function GimbalGlow({ sim, ack, geometry, accent, strength }: GimbalGlowProps) {
  const { size, pulseDiameter, pulseStroke } = geometry;

  const [lights, setLights] = useState<{ a: Light; b: Light; lit: "a" | "b" }>({ a: { accent, strength }, b: { accent, strength }, lit: "a" });
  const shown = lights[lights.lit];
  if (shown.accent !== accent || shown.strength !== strength) {
    // Hand the new colour to the layer that is dark, then swap which one is lit.
    setLights(lights.lit === "a" ? { ...lights, b: { accent, strength }, lit: "b" } : { ...lights, a: { accent, strength }, lit: "a" });
  }

  const breathStyle = useAnimatedStyle(() => {
    const breath = sim.get().breath;
    return { opacity: 0.84 + 0.16 * breath, transform: [{ scale: 1 + 0.04 * breath }] };
  });
  const pulseStyle = useAnimatedStyle(() => {
    const progress = ack.get();
    const opened = 1 - (1 - progress) * (1 - progress) * (1 - progress);
    return {
      opacity: progress <= 0 || progress >= 1 ? 0 : 0.6 * (1 - progress),
      transform: [{ scale: 0.6 + 0.56 * opened }],
    };
  });

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, breathStyle]}>
        <Animated.View style={[StyleSheet.absoluteFill, fade, { opacity: lights.lit === "a" ? 1 : 0 }]}>
          <GlowDisc size={size} accent={lights.a.accent} strength={lights.a.strength} />
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, fade, { opacity: lights.lit === "b" ? 1 : 0 }]}>
          <GlowDisc size={size} accent={lights.b.accent} strength={lights.b.strength} />
        </Animated.View>
      </Animated.View>
      <Animated.View
        style={[
          {
            position: "absolute",
            left: (size - pulseDiameter) / 2,
            top: (size - pulseDiameter) / 2,
            width: pulseDiameter,
            height: pulseDiameter,
            borderRadius: pulseDiameter / 2,
            borderWidth: pulseStroke,
            borderColor: accent,
          },
          pulseStyle,
        ]}
      />
    </>
  );
}

/** Reanimated CSS transition: the only thing a change of state animates here is opacity. */
const fade = { transitionProperty: "opacity", transitionDuration: 520, transitionTimingFunction: ease.cssOut } as const;
