import type { LucideIcon } from "lucide-react-native";
import { Text as RNText, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";

import { useTheme } from "@/theme";

import { useStatusColors, type StatusTone } from "./tone";

export interface ChipProps {
  label: string;
  tone?: StatusTone;
  icon?: LucideIcon;
  mono?: boolean;
  /** outline only, no fill */
  outline?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** A status or fact in 22pt: dim fill in the status colour, or an outline. */
export function Chip({ label, tone = "neutral", icon: Glyph, mono, outline, style }: ChipProps) {
  const t = useTheme();
  const { fg, bg } = useStatusColors(tone);
  return (
    <View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          alignSelf: "flex-start",
          gap: t.space.xs,
          paddingHorizontal: t.space.sm,
          minHeight: 22,
          borderRadius: t.radius.chip,
          borderCurve: "continuous",
          backgroundColor: outline ? "transparent" : bg,
          borderWidth: outline ? 1 : 0,
          borderColor: tone === "neutral" ? t.c.controlRule : fg,
        },
        style,
      ]}>
      {Glyph ? <Glyph size={12} color={fg} strokeWidth={2} /> : null}
      <RNText numberOfLines={1} style={[(mono ? t.type.monoSmall : t.type.meta) as TextStyle, { color: fg, fontFamily: mono ? t.font.monoMedium : t.font.uiSemi, fontVariant: ["tabular-nums"], flexShrink: 1 }]}>
        {label}
      </RNText>
    </View>
  );
}
