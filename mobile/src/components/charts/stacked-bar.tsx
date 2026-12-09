import { View } from "react-native";

import { useStatusColors, type StatusTone } from "@/components/ui";
import { useTheme, type Palette } from "@/theme";

import { defaultFormatValue } from "./shared";

export interface StackedBarProps {
  segments: { key: string; value: number; tone?: StatusTone }[];
  height?: number;
  /** the whole the segments are part of; any remainder shows as empty track (2 of 3 replicas ready) */
  total?: number;
  /** formats values in the screen-reader summary */
  formatValue?: (value: number) => string;
  accessibilityLabel?: string;
}

/** Segments without a tone are parts of one neutral whole: one hue, stepping lighter in order. */
const NEUTRAL_STEPS = [1, 0.7, 0.5, 0.36, 0.26];
const GAP = 2;

const toneColor = (c: Palette, tone: Exclude<StatusTone, "neutral">): string => c[tone];

/** One horizontal bar split into proportional segments (cost by node, replicas ready). */
export function StackedBar({ segments, height = 8, total, formatValue = defaultFormatValue, accessibilityLabel }: StackedBarProps) {
  const t = useTheme();
  const neutral = useStatusColors("neutral").fg;

  const parts = segments.filter((s) => Number.isFinite(s.value) && s.value > 0);
  const sum = parts.reduce((acc, s) => acc + s.value, 0);
  const rest = total !== undefined && Number.isFinite(total) ? Math.max(0, total - sum) : 0;

  let neutralIndex = 0;
  const painted = parts.map((s) => {
    if (s.tone && s.tone !== "neutral") return { ...s, color: toneColor(t.c, s.tone), opacity: 1 };
    const opacity = NEUTRAL_STEPS[Math.min(neutralIndex, NEUTRAL_STEPS.length - 1)];
    neutralIndex += 1;
    return { ...s, color: neutral, opacity };
  });

  const summary = accessibilityLabel ?? (parts.length > 0 ? parts.map((s) => `${s.key} ${formatValue(s.value)}`).join(", ") : "No data");

  return (
    <View
      style={{ height, borderRadius: height / 2, overflow: "hidden", flexDirection: "row", gap: GAP, backgroundColor: sum + rest > 0 ? undefined : t.c.well }}
      accessible
      role="img"
      aria-label={summary}
    >
      {painted.map((s) => (
        <View key={s.key} style={{ flexGrow: s.value, flexShrink: 1, flexBasis: 0, minWidth: GAP, backgroundColor: s.color, opacity: s.opacity }} />
      ))}
      {rest > 0 ? <View style={{ flexGrow: rest, flexShrink: 1, flexBasis: 0, backgroundColor: t.c.well }} /> : null}
    </View>
  );
}
