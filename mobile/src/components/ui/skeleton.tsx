import type { StyleProp, ViewStyle } from "react-native";
import Animated, { css, useReducedMotion } from "react-native-reanimated";

import { ease, useTheme } from "@/theme";

export interface SkeletonProps {
  width?: number | `${number}%`;
  height?: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
}

// Opacity only, slow and shallow: it should read as "arriving", not as activity.
const breathe = css.keyframes({ from: { opacity: 1 }, to: { opacity: 0.45 } });

/** A placeholder block in the shape of what is loading. Still under reduced motion. */
export function Skeleton({ width = "100%", height = 16, radius, style }: SkeletonProps) {
  const t = useTheme();
  const reduced = useReducedMotion();
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        { width, height, borderRadius: radius ?? t.radius.chip, borderCurve: "continuous", backgroundColor: t.c.rule },
        reduced ? null : { animationName: breathe, animationDuration: 900, animationTimingFunction: ease.cssInOut, animationIterationCount: "infinite", animationDirection: "alternate" },
        style,
      ]}
    />
  );
}
