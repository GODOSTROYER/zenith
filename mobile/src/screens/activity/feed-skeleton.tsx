import { View } from "react-native";

import { Skeleton } from "@/components/ui";
import { useTheme } from "@/theme";

const WIDTHS = ["72%", "58%", "80%", "64%", "76%", "52%"] as const;

/** First-load placeholder in the shape of the timeline: a rail of dots with two lines each. */
export function FeedSkeleton() {
  const t = useTheme();
  const rail = t.space.xl;
  const dot = t.space.sm;
  return (
    <View accessibilityLabel="Loading activity" style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xl }}>
      <Skeleton width={72} height={12} />
      <View style={{ paddingTop: t.space.sm }}>
        {WIDTHS.map((width, index) => (
          <View key={width} style={{ flexDirection: "row", gap: t.space.md }}>
            <View style={{ width: rail, alignItems: "center" }}>
              <View style={{ width: 1, height: t.space.lg, backgroundColor: index === 0 ? "transparent" : t.c.rule }} />
              <Skeleton width={dot} height={dot} radius={t.radius.pill} />
              <View style={{ width: 1, flex: 1, backgroundColor: index === WIDTHS.length - 1 ? "transparent" : t.c.rule }} />
            </View>
            <View style={{ flex: 1, gap: t.space.sm, paddingVertical: t.space.md }}>
              <Skeleton width={width} />
              <Skeleton width="44%" height={12} />
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}
