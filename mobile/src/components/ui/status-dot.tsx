import { View } from "react-native";
import Animated, { css, useReducedMotion } from "react-native-reanimated";

import { ease } from "@/theme";

import { useStatusColors, type StatusTone } from "./tone";

export interface StatusDotProps {
  tone?: StatusTone;
  /** a soft expanding ring — only while something is genuinely in progress */
  pulse?: boolean;
  size?: number;
  /** names the status for screen readers when the dot stands alone */
  label?: string;
}

// A loop with no state change: a Reanimated CSS animation, transform + opacity only.
const ring = css.keyframes({
  from: { opacity: 0.5, transform: [{ scale: 1 }] },
  to: { opacity: 0, transform: [{ scale: 2.75 }] },
});

/** Status dot. `pulse` only while something is genuinely in progress. */
export function StatusDot({ tone = "neutral", pulse, size = 8, label }: StatusDotProps) {
  const { fg } = useStatusColors(tone);
  const reduced = useReducedMotion();
  const round = { width: size, height: size, borderRadius: size / 2, backgroundColor: fg } as const;
  return (
    <View accessible={!!label} accessibilityRole={label ? "image" : undefined} accessibilityLabel={label} style={{ width: size, height: size }}>
      {pulse ? (
        reduced ? (
          // Reduced motion keeps the signal and drops the movement: a still halo.
          <View style={[round, { position: "absolute", opacity: 0.28, transform: [{ scale: 1.9 }] }]} />
        ) : (
          <Animated.View style={[round, { position: "absolute", animationName: ring, animationDuration: 1600, animationTimingFunction: ease.cssOut, animationIterationCount: "infinite" }]} />
        )
      ) : null}
      <View style={round} />
    </View>
  );
}
