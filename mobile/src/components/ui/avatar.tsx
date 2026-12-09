import { Text as RNText, View } from "react-native";

import { useTheme } from "@/theme";

import { useStatusColors, type StatusTone } from "./tone";

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.slice(0, 2).map((part) => Array.from(part)[0]?.toUpperCase() ?? "");
  return letters.join("") || "?";
}

/** Initials in a round tile. */
export function Avatar({ name, size = 36, tone = "neutral" }: { name: string; size?: number; tone?: StatusTone }) {
  const t = useTheme();
  const { fg, bg } = useStatusColors(tone);
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={name} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
      {/* the size follows the tile, so it cannot come from the type scale */}
      <RNText allowFontScaling={false} style={{ fontFamily: t.font.uiSemi, fontSize: Math.round(size * 0.38), color: fg }}>
        {initialsOf(name)}
      </RNText>
    </View>
  );
}
