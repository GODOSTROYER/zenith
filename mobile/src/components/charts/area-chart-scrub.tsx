import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { GestureDetector, PointerType, useHoverGesture, usePanGesture, useSimultaneousGestures, type HoverGestureConfig, type PanGestureConfig } from "react-native-gesture-handler";
import Animated, { ReduceMotion, useAnimatedReaction, useAnimatedStyle, useDerivedValue, useSharedValue, withDelay, withTiming, type SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { Text, useStatusColors, type StatusTone } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { duration, ease, useTheme } from "@/theme";

export interface AreaChartScrubProps {
  /** plot size in points; the layer fills it */
  width: number;
  height: number;
  /** pixel position of every plotted point, same order as `points` */
  xs: number[];
  ys: number[];
  points: { t: string; v: number }[];
  tone: StatusTone;
  formatValue: (value: number) => string;
  formatTime: (t: string) => string;
}

const TOUCH = PointerType.TOUCH;
/** A touch that turns into a scroll fails inside this window, so the cursor never flashes mid-scroll. */
const HOLD_MS = 120;
/** Opacity only, so it is kept under reduced motion. */
const FADE = { duration: duration.press, easing: ease.out, reduceMotion: ReduceMotion.Never };
const DOT = 8;
const HALO = 16;
/** space between the cursor rule and the readout beside it */
const READOUT_GAP = 8;

/**
 * Web only. Gesture Handler 3.3 drops a detector-level `touchAction` every time a gesture's config
 * is re-applied, which leaves `touch-action: none` on the plot — a page could not be scrolled by a
 * swipe that starts on the chart. The same setting carried in the gesture config survives; the
 * handler accepts it at runtime although the public config type leaves it out.
 */
function withWebTouch<T extends object>(config: T): T {
  return process.env.EXPO_OS === "web" ? { ...config, touchAction: "pan-y", userSelect: "none" } : config;
}

function selectTick() {
  haptic.select();
}

/**
 * The scrub layer over an AreaChart's plot: hold or drag (touch), hover or drag
 * (mouse) to read a value. The cursor, dot and readout position run on the UI
 * runtime from one shared index; React re-renders only the readout's text, and
 * only when the index changes.
 */
export function AreaChartScrub({ width, height, xs, ys, points, tone, formatValue, formatTime }: AreaChartScrubProps) {
  const t = useTheme();
  const { fg } = useStatusColors(tone);

  const last = Math.max(0, Math.min(xs.length, ys.length, points.length) - 1);
  const x0 = xs[0] ?? 0;
  const step = last > 0 ? ((xs[last] ?? x0) - x0) / last : 0;

  const index = useSharedValue(last);
  const pressed = useSharedValue(false);
  const hovering = useSharedValue(false);
  const opacity = useSharedValue(0);
  const readoutWidth = useSharedValue(0);

  const indexAt = (x: number) => {
    "worklet";
    if (step <= 0) return 0;
    return Math.min(last, Math.max(0, Math.round((x - x0) / step)));
  };

  const panConfig: PanGestureConfig = {
    // Horizontal intent scrubs; vertical intent is left to the screen's scroll view.
    activeOffsetX: [-6, 6],
    failOffsetY: [-14, 14],
    onBegin: (event) => {
      "worklet";
      pressed.set(true);
      index.set(indexAt(event.x));
      if (!hovering.get()) opacity.set(withDelay(HOLD_MS, withTiming(1, FADE), ReduceMotion.Never));
    },
    onActivate: () => {
      "worklet";
      opacity.set(withTiming(1, FADE));
    },
    onUpdate: (event) => {
      "worklet";
      const next = indexAt(event.x);
      if (next === index.get()) return;
      index.set(next);
      // One tick per step crossed — never per frame.
      scheduleOnRN(selectTick);
    },
    onFinalize: () => {
      "worklet";
      pressed.set(false);
      if (!hovering.get()) opacity.set(withTiming(0, FADE));
    },
  };
  const pan = usePanGesture(withWebTouch(panConfig));

  // A mouse or trackpad reads values without pressing. Touch never hovers.
  const hoverConfig: HoverGestureConfig = {
    onBegin: (event) => {
      "worklet";
      if (event.pointerType === TOUCH) return;
      hovering.set(true);
      index.set(indexAt(event.x));
      opacity.set(withTiming(1, FADE));
    },
    onUpdate: (event) => {
      "worklet";
      if (event.pointerType === TOUCH) return;
      index.set(indexAt(event.x));
    },
    onFinalize: () => {
      "worklet";
      hovering.set(false);
      if (!pressed.get()) opacity.set(withTiming(0, FADE));
    },
  };
  const hover = useHoverGesture(withWebTouch(hoverConfig));

  const gesture = useSimultaneousGestures(pan, hover);

  const cursorX = useDerivedValue(() => xs[Math.min(index.get(), last)] ?? 0);
  const cursorY = useDerivedValue(() => ys[Math.min(index.get(), last)] ?? 0);

  const ruleStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateX: cursorX.get() - 0.5 }],
  }));
  const dotStyle = useAnimatedStyle(() => ({
    opacity: opacity.get(),
    transform: [{ translateX: cursorX.get() - HALO / 2 }, { translateY: cursorY.get() - HALO / 2 }],
  }));
  const readoutStyle = useAnimatedStyle(() => {
    const x = cursorX.get();
    const w = readoutWidth.get();
    // Sits beside the cursor so it never covers the point being read; flips when it would leave the plot.
    let left = x + READOUT_GAP;
    if (left + w > width) left = x - READOUT_GAP - w;
    return {
      opacity: w > 0 ? opacity.get() : 0,
      transform: [{ translateX: Math.max(0, left) }],
    };
  });

  return (
    <GestureDetector gesture={gesture} touchAction="pan-y" userSelect="none">
      <View style={[styles.layer, { width, height }]} collapsable={false} aria-hidden importantForAccessibility="no-hide-descendants">
        <Animated.View style={[styles.rule, { backgroundColor: t.c.ruleStrong }, ruleStyle]} />
        <Animated.View style={[styles.dot, dotStyle]}>
          <View style={[styles.halo, { backgroundColor: fg }]} />
          <View style={[styles.core, { backgroundColor: fg }]} />
        </Animated.View>
        <Animated.View style={[styles.readout, readoutStyle]} onLayout={(event) => readoutWidth.set(event.nativeEvent.layout.width)}>
          <ScrubReadout index={index} points={points} formatValue={formatValue} formatTime={formatTime} />
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

/** Value over time for the scrubbed point. Owns the only React state in the interaction. */
function ScrubReadout({ index, points, formatValue, formatTime }: { index: SharedValue<number> } & Pick<AreaChartScrubProps, "points" | "formatValue" | "formatTime">) {
  const t = useTheme();
  const [shown, setShown] = useState(Math.max(0, points.length - 1));

  useAnimatedReaction(
    () => index.get(),
    (current, previous) => {
      if (current !== previous) scheduleOnRN(setShown, current);
    },
  );

  const point = points[Math.min(shown, points.length - 1)];
  if (!point) return null;
  return (
    <View
      style={{
        backgroundColor: t.c.overlay,
        borderColor: t.c.rule,
        borderWidth: 1,
        borderRadius: t.radius.chip,
        borderCurve: "continuous",
        paddingHorizontal: t.space.sm,
        paddingVertical: t.space.xs,
      }}
    >
      <Text variant="mono" tabular numberOfLines={1}>
        {formatValue(point.v)}
      </Text>
      <Text variant="monoSmall" tone="faint" tabular numberOfLines={1}>
        {formatTime(point.t)}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  layer: { position: "absolute", left: 0, top: 0 },
  rule: { position: "absolute", left: 0, top: 0, bottom: 0, width: 1, pointerEvents: "none" },
  dot: { position: "absolute", left: 0, top: 0, width: HALO, height: HALO, alignItems: "center", justifyContent: "center", pointerEvents: "none" },
  halo: { position: "absolute", left: 0, top: 0, width: HALO, height: HALO, borderRadius: HALO / 2, opacity: 0.2 },
  core: { width: DOT, height: DOT, borderRadius: DOT / 2 },
  readout: { position: "absolute", left: 0, top: 0, pointerEvents: "none" },
});
