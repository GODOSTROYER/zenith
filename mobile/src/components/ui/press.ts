import { useState } from "react";
import { Pressable } from "react-native";
import Animated, { useReducedMotion, type CSSStyle } from "react-native-reanimated";

import { haptic } from "@/lib/haptics";
import { duration, ease, PRESS_SCALE } from "@/theme";

/** One animated node for button-like pressables: layout, visuals and the press transform live together. */
export const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

/** Which haptic a control fires when its press commits. One per user action. */
export type PressHaptic = "tap" | "select" | "commit" | "none";

export function fireHaptic(kind: PressHaptic | undefined) {
  if (!kind || kind === "none") return;
  haptic[kind]();
}

// A state-driven, two-value change with no gesture: a Reanimated CSS transition
// is the whole implementation. 120ms and 3% is the ceiling for something touched this often.
const REST: CSSStyle = {
  transform: [{ scale: 1 }],
  transitionProperty: "transform",
  transitionDuration: duration.press,
  transitionTimingFunction: ease.cssOut,
};
const DOWN: CSSStyle = { ...REST, transform: [{ scale: PRESS_SCALE }] };

/**
 * Press feedback for button-like things: scale to 0.97 in 120ms.
 * Under reduced motion the scale is dropped; callers dim with `pressed` instead.
 */
export function usePressScale() {
  const reduced = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  return {
    pressed,
    reduced,
    onPressIn: () => setPressed(true),
    onPressOut: () => setPressed(false),
    scaleStyle: reduced ? null : pressed ? DOWN : REST,
  };
}
