import type { LucideIcon } from "lucide-react-native";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View } from "react-native";
import Animated, { cancelAnimation, Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { Icon, Text } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { ease, PRESS_SCALE, useTheme } from "@/theme";

/** How long the finger has to stay down. Long enough to be a decision, short enough not to be a chore. */
const HOLD_MS = 1200;
/** Matches the kit's large Button so the footer reads the same with either control. */
const HEIGHT = 54;

export interface HoldButtonProps {
  /** says what holding does: "Hold to deploy to production" */
  title: string;
  /** the hold ran to the end: the deliberate confirmation happened */
  onConfirm: () => void;
  /** activated by assistive technology that cannot hold (switch or voice control): confirm another way */
  onAccessibleActivate: () => void;
  icon?: LucideIcon;
  loading?: boolean;
  disabled?: boolean;
  /** shown under the disabled button */
  disabledReason?: string;
  testID?: string;
}

/**
 * Press-and-hold to confirm a consequential action. The bar fills while the
 * finger is down; lifting early empties it and nothing happens. One medium
 * haptic lands on the frame the hold commits.
 *
 * Purpose: feedback for a continuous, interruptible gesture — a shared value
 * on the UI thread, linear because it is a timer, transform only.
 */
export function HoldButton({ title, onConfirm, onAccessibleActivate, icon, loading, disabled, disabledReason, testID }: HoldButtonProps) {
  const t = useTheme();
  const progress = useSharedValue(0);
  const [holding, setHolding] = useState(false);
  // The finger lifted before the bar filled: say that nothing happened.
  const [releasedEarly, setReleasedEarly] = useState(false);
  const off = !!disabled || !!loading;
  const ink = disabled ? "ghost" : "onSignal";

  // The fill stays full while the action runs; a failed attempt hands the button back empty.
  useEffect(() => {
    if (!loading) progress.set(withTiming(0, { duration: t.duration.fast, easing: ease.out }));
  }, [loading, progress, t.duration.fast]);

  const commit = () => {
    setHolding(false);
    haptic.commit();
    onConfirm();
  };

  const begin = () => {
    setHolding(true);
    setReleasedEarly(false);
    progress.set(
      // Never shortened by a reduce-motion setting: an instant "hold" would be a tap.
      withTiming(1, { duration: HOLD_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never }, (finished) => {
        "worklet";
        if (finished) scheduleOnRN(commit);
      }),
    );
  };

  const release = () => {
    setHolding(false);
    if (progress.get() >= 1) return;
    setReleasedEarly(true);
    cancelAnimation(progress);
    progress.set(withTiming(0, { duration: t.duration.fast, easing: ease.out }));
  };

  const fillStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: progress.get() }] }));

  return (
    <View style={{ alignSelf: "stretch", gap: t.space.xs }}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint="Press and hold for about a second to confirm."
        accessibilityState={{ disabled: off, busy: !!loading }}
        accessibilityActions={[{ name: "activate" }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "activate" && !off) onAccessibleActivate();
        }}
        disabled={off}
        onPressIn={begin}
        onPressOut={release}
        pressRetentionOffset={t.space.xl}>
        <Animated.View
          style={{
            height: HEIGHT,
            paddingHorizontal: t.space.xl,
            borderRadius: t.radius.control,
            borderCurve: "continuous",
            // Disabled the way the kit's Button is: it keeps its shape and gives up its colour.
            backgroundColor: disabled ? t.c.press : t.c.signal,
            overflow: "hidden",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: t.space.sm,
            transform: [{ scale: holding ? PRESS_SCALE : 1 }],
            transitionProperty: "transform",
            transitionDuration: t.duration.press,
            transitionTimingFunction: ease.cssOut,
          }}>
          <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.fill, { backgroundColor: t.c.onSignal }, fillStyle]} />
          {loading ? <ActivityIndicator size="small" color={t.c.onSignal} /> : icon ? <Icon icon={icon} tone={ink} size={18} strokeWidth={1.8} /> : null}
          <Text variant="button" tone={ink} numberOfLines={1} style={{ flexShrink: 1 }}>
            {holding ? "Keep holding" : title}
          </Text>
        </Animated.View>
      </Pressable>
      {/* Always one line under the button, so the footer never changes height mid-gesture. */}
      <Text variant="meta" tone={releasedEarly && !off ? "mute" : "faint"} align="center" accessibilityLiveRegion="polite">
        {disabled ? (disabledReason ?? "") : loading ? "Starting." : releasedEarly ? "Released early. Nothing was started." : "Press and hold until the bar fills."}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // A wash of the label colour sweeping left to right: visible on vermilion in every theme.
  fill: { opacity: 0.22, transformOrigin: "left center" },
});
