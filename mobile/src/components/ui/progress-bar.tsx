import { useState } from "react";
import { View } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";

import { ease, useTheme } from "@/theme";

import { a11yValue } from "./a11y";
import { useStatusColors, type StatusTone } from "./tone";

export interface ProgressBarProps {
  /** 0..1 */
  value: number;
  tone?: StatusTone;
  height?: number;
  /** names what is progressing, for screen readers */
  label?: string;
}

/** Determinate progress, 0..1. */
export function ProgressBar({ value, tone = "signal", height = 4, label }: ProgressBarProps) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const { fg } = useStatusColors(tone);
  const [track, setTrack] = useState(0);
  const clamped = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      {...a11yValue({ min: 0, max: 100, now: Math.round(clamped * 100) })}
      onLayout={(event) => setTrack(event.nativeEvent.layout.width)}
      style={{ height, borderRadius: height / 2, backgroundColor: t.c.well, overflow: "hidden" }}>
      {/* Absolutely positioned and childless: `width` may animate here, and the rounded end survives. */}
      <Animated.View
        style={[
          { position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: height / 2, backgroundColor: fg },
          track > 0 ? { width: track * clamped } : { width: `${clamped * 100}%` },
          track > 0 && !reduced ? { transitionProperty: "width", transitionDuration: t.duration.base, transitionTimingFunction: ease.cssOut } : null,
        ]}
      />
    </View>
  );
}
