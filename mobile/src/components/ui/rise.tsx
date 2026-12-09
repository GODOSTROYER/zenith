import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, { css, useReducedMotion } from "react-native-reanimated";

import { duration, ease } from "@/theme";

const fade = css.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });
const riseBy = (distance: number) => css.keyframes({ from: { opacity: 0, transform: [{ translateY: distance }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } });
const RISES = { 8: riseBy(8), 12: riseBy(12) } as const;

export interface RiseProps {
  children: ReactNode;
  /** false renders the content already in place, with no animation */
  play?: boolean;
  /** how far it travels, in points */
  distance?: keyof typeof RISES;
  /** milliseconds before it starts */
  delay?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Content arriving once: a fade with a short rise, fade only under reduced motion.
 *
 * A Reanimated CSS animation rather than an `entering` builder — on web an
 * `entering` animation with initial values leaves its element pinned to
 * `position: absolute`, which collapses the layout around it.
 */
export function Rise({ children, play = true, distance = 8, delay = 0, style }: RiseProps) {
  const reduced = useReducedMotion();
  return (
    <Animated.View
      style={[
        style,
        play
          ? { animationName: reduced ? fade : RISES[distance], animationDuration: duration.base, animationDelay: delay, animationTimingFunction: ease.cssOut, animationFillMode: "backwards" }
          : undefined,
      ]}>
      {children}
    </Animated.View>
  );
}
