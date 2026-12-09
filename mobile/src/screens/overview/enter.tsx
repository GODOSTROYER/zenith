import type { ReactNode } from "react";
import Animated, { css, useReducedMotion } from "react-native-reanimated";

import { duration, ease, space, STAGGER } from "@/theme";

// Opacity 0 → 1 with 8px of rise; under reduced motion the fade stays and the rise goes.
const rise = css.keyframes({ from: { opacity: 0, transform: [{ translateY: space.sm }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } });
const fade = css.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });

interface EnterProps {
  /** position in the stagger */
  index: number;
  /** true only during the first content render; sections that appear later simply appear */
  arriving: boolean;
  children: ReactNode;
}

/**
 * A section arriving with the page, staggered. Plays once, for wrappers that
 * mount during the first content render — a refetch never replays it.
 *
 * A Reanimated CSS animation rather than an `entering` builder: the 8px rise
 * needs `withInitialValues`, and on web Reanimated pins such an element to
 * `position: absolute` when it cleans the keyframes up, which collapses the page.
 */
export function Enter({ index, arriving, children }: EnterProps) {
  const reduced = useReducedMotion();
  return (
    <Animated.View
      style={
        arriving
          ? { animationName: reduced ? fade : rise, animationDuration: duration.base, animationDelay: index * STAGGER, animationTimingFunction: ease.cssOut, animationFillMode: "backwards" }
          : undefined
      }>
      {children}
    </Animated.View>
  );
}
