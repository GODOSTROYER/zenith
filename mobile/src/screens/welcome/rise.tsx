import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, { useReducedMotion, type CSSAnimationKeyframes } from "react-native-reanimated";

import { ease, STAGGER, useTheme } from "@/theme";

/** The sky gets one beat to itself before the first line arrives. */
const LEAD_IN = 120;

const rise: CSSAnimationKeyframes = {
  from: { opacity: 0, transform: [{ translateY: 8 }] },
  to: { opacity: 1, transform: [{ translateY: 0 }] },
};
const appear: CSSAnimationKeyframes = { from: { opacity: 0 }, to: { opacity: 1 } };

/**
 * One step of the Welcome entrance: opacity + 8px, `ease.out`, staggered by
 * `order`, played once on mount. Reduced motion keeps the fade and drops the travel.
 */
export function Rise({ order, children, style }: { order: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  return (
    <Animated.View
      style={[
        style,
        {
          animationName: reduced ? appear : rise,
          animationDuration: t.duration.base,
          animationDelay: LEAD_IN + order * STAGGER,
          animationTimingFunction: ease.cssOut,
          animationFillMode: "both",
        },
      ]}>
      {children}
    </Animated.View>
  );
}
