import { View } from "react-native";

import { Skeleton } from "@/components/ui";
import { useTheme } from "@/theme";

/** First-load placeholder with the silhouette of a `ProjectEntry`: name, makeup, two environment lines. */
export function ProjectEntrySkeleton() {
  const t = useTheme();
  return (
    <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.lg, gap: t.space.md }}>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width="42%" height={20} />
        <Skeleton width="74%" height={12} />
      </View>
      <View>
        {[0, 1].map((line) => (
          <View key={line} style={{ minHeight: t.hit, flexDirection: "row", alignItems: "center", gap: t.space.sm, borderTopWidth: 1, borderTopColor: t.c.rule }}>
            <View style={{ minWidth: t.space.huge * 2 }}>
              <Skeleton width={72} height={20} />
            </View>
            <Skeleton width={56} height={20} />
            <View style={{ flex: 1 }} />
            <Skeleton width={44} height={12} />
          </View>
        ))}
      </View>
    </View>
  );
}
