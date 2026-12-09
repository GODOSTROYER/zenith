import { View } from "react-native";

import { Skeleton } from "@/components/ui";
import { useTheme } from "@/theme";

/** First load: the shape of a small system — an entry point, two services, two resources — so the map does not jump in. */
export function MapSkeleton() {
  const t = useTheme();
  const tile = t.space.huge + t.space.lg;
  const pair = (
    <View style={{ flexDirection: "row", gap: t.space.xl }}>
      <View style={{ flex: 1 }}>
        <Skeleton height={tile} radius={t.radius.control} />
      </View>
      <View style={{ flex: 1 }}>
        <Skeleton height={tile} radius={t.radius.control} />
      </View>
    </View>
  );
  return (
    <View accessibilityLabel="Loading the system map" style={{ flex: 1, paddingHorizontal: t.space.gutter, paddingTop: t.space.sm, gap: t.space.xxxl }}>
      <View style={{ flexDirection: "row", gap: t.space.sm }}>
        <Skeleton width={t.space.huge + t.space.xl} height={t.space.xxl} radius={t.radius.pill} />
        <Skeleton width={t.space.huge + t.space.xl} height={t.space.xxl} radius={t.radius.pill} />
      </View>
      <View style={{ paddingHorizontal: t.space.xl }}>
        <Skeleton height={tile} radius={t.radius.control} />
      </View>
      {pair}
      {pair}
    </View>
  );
}
