import type { LucideIcon } from "lucide-react-native";
import { View } from "react-native";

import { useStatusColors, type StatusTone } from "./tone";

/** Round icon tile (the landing's "round-icon row" motif). */
export function IconTile({ icon: Glyph, tone = "neutral", size = 36 }: { icon: LucideIcon; tone?: StatusTone; size?: number }) {
  const { fg, bg } = useStatusColors(tone);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: bg }}>
      <Glyph size={Math.round(size * 0.5)} color={fg} strokeWidth={1.75} />
    </View>
  );
}
