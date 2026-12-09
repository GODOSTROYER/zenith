import { useEffect, useState } from "react";
import { Pressable, View, type LayoutChangeEvent } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";

import { haptic } from "@/lib/haptics";
import { ease, useTheme } from "@/theme";

import { a11yState } from "./a11y";
import { StatusDot } from "./status-dot";
import { Text } from "./text";
import type { StatusTone } from "./tone";

export interface SegmentedControlProps<T extends string> {
  options: { value: T; label: string; /** a small dot in this tone before the label (production = "prod") */ tone?: StatusTone }[];
  value: T;
  onChange: (next: T) => void;
  /** full width with equal segments (default true) */
  full?: boolean;
  disabled?: boolean;
  /** names the group for screen readers */
  label?: string;
}

/** Track padding; the thumb radius is the track radius minus this (concentric). */
const PAD = 3;

/** Single choice among a few peers. The thumb slides; the selection ticks. Fires `haptic.select()` itself. */
export function SegmentedControl<T extends string>({ options, value, onChange, full = true, disabled, label }: SegmentedControlProps<T>) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const [layouts, setLayouts] = useState<Record<string, { x: number; width: number }>>({});
  const [settled, setSettled] = useState(false);
  const active = layouts[value];
  const placed = !!active;

  // The thumb appears in place; only later moves animate.
  useEffect(() => {
    if (!placed || settled) return;
    const frame = requestAnimationFrame(() => setSettled(true));
    return () => cancelAnimationFrame(frame);
  }, [placed, settled]);

  const measure = (key: string) => (event: LayoutChangeEvent) => {
    const { x, width } = event.nativeEvent.layout;
    setLayouts((current) => (current[key]?.x === x && current[key]?.width === width ? current : { ...current, [key]: { x, width } }));
  };

  const thumbRadius = t.radius.control - PAD;

  return (
    <View
      accessibilityRole="radiogroup"
      accessibilityLabel={label}
      style={{ flexDirection: "row", alignSelf: full ? "stretch" : "flex-start", backgroundColor: t.c.well, borderRadius: t.radius.control, borderCurve: "continuous", padding: PAD, gap: t.space.hair, opacity: disabled ? 0.5 : 1 }}>
      {active ? (
        // Absolutely positioned and childless: the one place `width` may animate (the corners survive).
        <Animated.View
          style={[
            {
              position: "absolute",
              top: PAD,
              bottom: PAD,
              left: 0,
              width: active.width,
              transform: [{ translateX: active.x }],
              borderRadius: thumbRadius,
              borderCurve: "continuous",
              backgroundColor: t.c.overlay,
              borderWidth: 1,
              borderColor: t.c.rule,
              pointerEvents: "none",
            },
            settled && !reduced ? { transitionProperty: ["transform", "width"], transitionDuration: t.duration.base, transitionTimingFunction: ease.cssInOut } : null,
          ]}
        />
      ) : null}
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            {...a11yState({ checked: selected, disabled: !!disabled })}
            disabled={disabled}
            onLayout={measure(option.value)}
            // 40pt control: the slop completes the 44pt target without touching its neighbours sideways
            hitSlop={{ top: t.space.xs, bottom: t.space.xs }}
            onPress={() => {
              if (selected) return;
              haptic.select();
              onChange(option.value);
            }}
            style={({ pressed }) => ({
              flex: full ? 1 : undefined,
              minHeight: 34,
              paddingHorizontal: t.space.md,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: t.space.xs + t.space.hair,
              borderRadius: thumbRadius,
              borderCurve: "continuous",
              // until the first measure lands, the selected segment paints its own thumb
              backgroundColor: selected && !placed ? t.c.overlay : "transparent",
              opacity: pressed && !selected ? 0.6 : 1,
            })}>
            {option.tone ? <StatusDot tone={option.tone} size={6} /> : null}
            {/* One weight for both states, so selecting never changes a segment's width. */}
            <Text variant="secondary" tone={selected ? "ink" : "mute"} numberOfLines={1} style={{ fontFamily: t.font.uiSemi, flexShrink: 1 }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
