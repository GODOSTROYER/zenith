import { useEffect, useState } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Whether press-and-hold is a fair way to ask for a deliberate confirmation.
 *
 * It is not when a screen reader drives the app (a timed hold cannot be
 * performed by double-tap), when the person asked for reduced motion (the
 * filling bar is the instruction), or on web (no touch-hold convention, and a
 * pointer leaving the button would cancel). Those cases confirm with a normal
 * press followed by a native dialog instead.
 *
 * Starts false and turns true only once both settings are known, so the hold
 * is never offered to someone who cannot use it.
 */
export function useHoldAvailable(): boolean {
  const [screenReader, setScreenReader] = useState<boolean | null>(null);
  const [reduceMotion, setReduceMotion] = useState<boolean | null>(null);

  useEffect(() => {
    if (process.env.EXPO_OS === "web") return;
    let alive = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((on) => alive && setScreenReader(on))
      .catch(() => alive && setScreenReader(true));
    AccessibilityInfo.isReduceMotionEnabled()
      .then((on) => alive && setReduceMotion(on))
      .catch(() => alive && setReduceMotion(true));
    const reader = AccessibilityInfo.addEventListener("screenReaderChanged", setScreenReader);
    const motion = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => {
      alive = false;
      reader.remove();
      motion.remove();
    };
  }, []);

  return process.env.EXPO_OS !== "web" && screenReader === false && reduceMotion === false;
}
