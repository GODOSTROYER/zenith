import { cubicBezier, Easing } from "react-native-reanimated";

/**
 * Shared curves and springs (values from the expo-animation skill).
 * Motion communicates state; nothing animates without meaning. Never ease-in.
 */
export const ease = {
  /** withTiming / layout animation `.easing(...)` */
  out: Easing.bezier(0.23, 1, 0.32, 1),
  inOut: Easing.bezier(0.77, 0, 0.175, 1),
  sheet: Easing.bezier(0.32, 0.72, 0, 1),
  /** Reanimated CSS transitions (`transitionTimingFunction`) */
  cssOut: cubicBezier(0.23, 1, 0.32, 1),
  cssInOut: cubicBezier(0.77, 0, 0.175, 1),
} as const;

/** Apple's two-parameter spring form. Add `velocity` when a gesture hands off. */
export const spring = {
  settle: { duration: 400, dampingRatio: 1 },
  snap: { duration: 400, dampingRatio: 0.8 },
  sheet: { duration: 300, dampingRatio: 0.8 },
} as const;

/** Press scale for button-like pressables. Full-width rows highlight instead. */
export const PRESS_SCALE = 0.97;

/** Stagger between list items entering together, ms. */
export const STAGGER = 45;
