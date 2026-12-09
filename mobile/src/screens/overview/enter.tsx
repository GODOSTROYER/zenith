import type { ReactNode } from "react";
import Animated, { FadeIn, FadeInDown, ReduceMotion, useReducedMotion } from "react-native-reanimated";

import { duration, ease, space, STAGGER } from "@/theme";

interface EnterProps {
  /** position in the stagger */
  index: number;
  /** true only during the first content render; sections that appear later simply appear */
  arriving: boolean;
  children: ReactNode;
}

/**
 * A section arriving with the page: opacity 0 → 1 and 8px of rise, staggered.
 * Plays once, when the wrapper mounts during the first content render — a
 * refetch never replays it. Reduced motion keeps the fade and drops the rise.
 */
export function Enter({ index, arriving, children }: EnterProps) {
  const reduced = useReducedMotion();
  const delay = index * STAGGER;
  const entering = !arriving
    ? undefined
    : reduced
      ? FadeIn.duration(duration.base).delay(delay).reduceMotion(ReduceMotion.Never)
      : FadeInDown.duration(duration.base)
          .delay(delay)
          .easing(ease.out)
          .withInitialValues({ opacity: 0, transform: [{ translateY: space.sm }] });

  return <Animated.View entering={entering}>{children}</Animated.View>;
}
