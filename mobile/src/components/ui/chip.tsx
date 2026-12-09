import type { LucideIcon } from "lucide-react-native";
import type { ReactNode } from "react";
import { Text as RNText, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";

import { useTheme } from "@/theme";

import { useStatusColors, type StatusTone } from "./tone";

export interface ChipProps {
  label: string;
  tone?: StatusTone;
  icon?: LucideIcon;
  /** custom element before the label (a status dot) — an alternative to `icon` */
  leading?: ReactNode;
  mono?: boolean;
  /** outline only, no fill */
  outline?: boolean;
  /** layout of the chip in its parent (margins, alignSelf) */
  style?: StyleProp<ViewStyle>;
}

/** A status or fact in 22pt: dim fill in the status colour, or an outline. */
export function Chip({ label, tone = "neutral", icon: Glyph, leading, mono, outline, style }: ChipProps) {
  const t = useTheme();
  const { fg, bg } = useStatusColors(tone);
  return (
    // The outer row is invisible: it lets the chip hug its content in a column (never stretching)
    // and sit centred in a row, whatever the parent's alignItems is.
    <View style={[{ flexDirection: "row", alignItems: "center" }, style]}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          flexShrink: 1,
          gap: t.space.xs,
          paddingHorizontal: t.space.sm,
          minHeight: 22,
          borderRadius: t.radius.chip,
          borderCurve: "continuous",
          backgroundColor: outline ? "transparent" : bg,
          borderWidth: outline ? 1 : 0,
          borderColor: tone === "neutral" ? t.c.controlRule : fg,
        }}>
        {leading ?? (Glyph ? <Glyph size={12} color={fg} strokeWidth={2} /> : null)}
        <RNText numberOfLines={1} style={[(mono ? t.type.monoSmall : t.type.meta) as TextStyle, { color: fg, fontFamily: mono ? t.font.monoMedium : t.font.uiSemi, fontVariant: ["tabular-nums"], flexShrink: 1 }]}>
          {label}
        </RNText>
      </View>
    </View>
  );
}
