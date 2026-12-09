import { useEffect, useEffectEvent } from "react";
import { View } from "react-native";
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures } from "react-native-gesture-handler";
import Animated, { cancelAnimation, ReduceMotion, useAnimatedStyle, useSharedValue, withDecay, withSpring, withTiming } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { ease, spring, useTheme } from "@/theme";

import { MAX_ZOOM, MIN_ZOOM } from "./metrics";
import type { MapViewportProps } from "./viewport-types";

/** How much of a drag or pinch gets through once it is past a limit. */
const RESISTANCE = 0.35;

interface Geometry {
  contentWidth: number;
  contentHeight: number;
  width: number;
  height: number;
  /** extra room under the canvas while the inspector sheet covers the bottom */
  pad: number;
}

const clampTo = (value: number, low: number, high: number) => {
  "worklet";
  return Math.min(high, Math.max(low, value));
};

/**
 * Where the canvas may sit at a scale. An axis the canvas fits on is pinned
 * (centred across, top-aligned down), so at 1:1 the map behaves like a page
 * that only scrolls vertically.
 */
const limits = (scale: number, g: Geometry) => {
  "worklet";
  const w = g.contentWidth * scale;
  const h = g.contentHeight * scale + g.pad;
  const centred = (g.width - w) / 2;
  return {
    minX: w <= g.width ? centred : g.width - w,
    maxX: w <= g.width ? centred : 0,
    minY: h <= g.height ? 0 : g.height - h,
    maxY: 0,
  };
};

/**
 * The map's viewport on a touch screen: one finger drags (with momentum and a
 * rubber-band edge), two fingers pinch about the point between them. Scale is
 * held to 0.6–2 and springs back when a pinch overshoots. Everything runs on
 * the UI thread; React only hears that the reader took over (`onFree`).
 */
export function GestureViewport({ contentWidth, contentHeight, width, height, view, fitScale, onFree, focus, obstructed = 0, children }: MapViewportProps) {
  const t = useTheme();
  const scale = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);
  const pad = focus ? obstructed : 0;
  const geometry = useSharedValue<Geometry>({ contentWidth, contentHeight, width, height, pad });

  // Geometry changed under a hand-placed view (rotation, a node added, the sheet closing): pull it back inside its limits.
  const keepInside = useEffectEvent((next: Geometry) => {
    if (view !== "free") return;
    const bounds = limits(scale.get(), next);
    const timing = { duration: t.duration.base, easing: ease.out };
    tx.set(withTiming(clampTo(tx.get(), bounds.minX, bounds.maxX), timing));
    ty.set(withTiming(clampTo(ty.get(), bounds.minY, bounds.maxY), timing));
  });
  useEffect(() => {
    const next: Geometry = { contentWidth, contentHeight, width, height, pad };
    geometry.set(next);
    keepInside(next);
  }, [contentWidth, contentHeight, width, height, pad, geometry]);

  // The view the screen asked for. No finger is involved, so this is timed, not sprung.
  useEffect(() => {
    if (view === "free") return;
    const target = view === "fit" ? fitScale : 1;
    const bounds = limits(target, { contentWidth, contentHeight, width, height, pad });
    const timing = { duration: t.duration.base, easing: ease.out };
    scale.set(withTiming(target, timing));
    tx.set(withTiming(bounds.maxX, timing));
    ty.set(withTiming(clampTo(ty.get(), bounds.minY, bounds.maxY), timing));
  }, [view, fitScale, contentWidth, contentHeight, width, height, pad, scale, tx, ty, t.duration.base]);

  // The inspector sheet covers the lower part of the map: bring the node it is about into the part still in sight.
  const focusTop = focus?.y;
  const focusHeight = focus?.height;
  useEffect(() => {
    if (focusTop === undefined || focusHeight === undefined) return;
    const s = scale.get();
    const visible = height - obstructed;
    const top = focusTop * s + ty.get();
    if (top >= t.space.sm && top + focusHeight * s <= visible - t.space.sm) return;
    const bounds = limits(s, { contentWidth, contentHeight, width, height, pad: obstructed });
    const centred = visible / 2 - (focusTop + focusHeight / 2) * s;
    ty.set(withTiming(clampTo(centred, bounds.minY, bounds.maxY), { duration: t.duration.base, easing: ease.out }));
  }, [focusTop, focusHeight, obstructed, contentWidth, contentHeight, width, height, scale, ty, t.duration.base, t.space.sm]);

  /** Let go: coast with the finger's velocity, or spring back if the canvas is past a limit. */
  const release = (velocityX: number, velocityY: number) => {
    "worklet";
    const bounds = limits(clampTo(scale.get(), MIN_ZOOM, MAX_ZOOM), geometry.get());
    const x = tx.get();
    const y = ty.get();
    if (bounds.minX === bounds.maxX || x < bounds.minX || x > bounds.maxX) tx.set(withSpring(clampTo(x, bounds.minX, bounds.maxX), { ...spring.snap, velocity: velocityX }));
    else tx.set(withDecay({ velocity: velocityX, clamp: [bounds.minX, bounds.maxX], rubberBandEffect: true, reduceMotion: ReduceMotion.Never }));
    if (bounds.minY === bounds.maxY || y < bounds.minY || y > bounds.maxY) ty.set(withSpring(clampTo(y, bounds.minY, bounds.maxY), { ...spring.snap, velocity: velocityY }));
    else ty.set(withDecay({ velocity: velocityY, clamp: [bounds.minY, bounds.maxY], rubberBandEffect: true, reduceMotion: ReduceMotion.Never }));
  };

  const pan = usePanGesture({
    maxPointers: 2,
    averageTouches: true,
    onActivate: () => {
      "worklet";
      cancelAnimation(tx);
      cancelAnimation(ty);
      scheduleOnRN(onFree);
    },
    onUpdate: (event) => {
      "worklet";
      const bounds = limits(scale.get(), geometry.get());
      const x = tx.get();
      const y = ty.get();
      tx.set(bounds.minX === bounds.maxX ? bounds.minX : x + event.changeX * (x < bounds.minX || x > bounds.maxX ? RESISTANCE : 1));
      ty.set(bounds.minY === bounds.maxY ? bounds.maxY : y + event.changeY * (y < bounds.minY || y > bounds.maxY ? RESISTANCE : 1));
    },
    onDeactivate: (event) => {
      "worklet";
      release(event.velocityX, event.velocityY);
    },
  });

  const pinch = usePinchGesture({
    onActivate: () => {
      "worklet";
      cancelAnimation(scale);
      cancelAnimation(tx);
      cancelAnimation(ty);
      scheduleOnRN(onFree);
    },
    onUpdate: (event) => {
      "worklet";
      const current = scale.get();
      const pushing = (current < MIN_ZOOM && event.scaleChange < 1) || (current > MAX_ZOOM && event.scaleChange > 1);
      const ratio = pushing ? 1 + (event.scaleChange - 1) * RESISTANCE : event.scaleChange;
      // Scale about the point between the fingers, so what is being looked at stays under them.
      scale.set(current * ratio);
      tx.set(event.focalX - (event.focalX - tx.get()) * ratio);
      ty.set(event.focalY - (event.focalY - ty.get()) * ratio);
      focalX.set(event.focalX);
      focalY.set(event.focalY);
    },
    onDeactivate: () => {
      "worklet";
      const current = scale.get();
      const target = clampTo(current, MIN_ZOOM, MAX_ZOOM);
      const ratio = target / current;
      const bounds = limits(target, geometry.get());
      scale.set(withSpring(target, spring.settle));
      tx.set(withSpring(clampTo(focalX.get() - (focalX.get() - tx.get()) * ratio, bounds.minX, bounds.maxX), spring.settle));
      ty.set(withSpring(clampTo(focalY.get() - (focalY.get() - ty.get()) * ratio, bounds.minY, bounds.maxY), spring.settle));
    },
  });

  const gesture = useSimultaneousGestures(pan, pinch);

  const canvasStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tx.get() }, { translateY: ty.get() }, { scale: scale.get() }],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={{ flex: 1, overflow: "hidden" }}>
        <Animated.View style={[{ position: "absolute", left: 0, top: 0, width: contentWidth, height: contentHeight, transformOrigin: "left top" }, canvasStyle]}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}
