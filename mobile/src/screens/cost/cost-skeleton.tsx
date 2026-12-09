import { View } from "react-native";

import { Skeleton, SkeletonRows } from "@/components/ui";
import { useTheme } from "@/theme";

/** First-load placeholder in the shape of the screen: figure, budget meter, ledger. */
export function CostSkeleton() {
  const t = useTheme();
  return (
    <View accessibilityLabel="Loading the cost estimate" style={{ gap: t.space.xl }}>
      <View style={{ gap: t.space.md }}>
        <Skeleton width={96} height={22} />
        <Skeleton width={132} height={44} radius={t.radius.control} />
        <Skeleton width="90%" height={12} />
        <Skeleton width="60%" height={12} />
      </View>
      <View style={{ gap: t.space.sm }}>
        <Skeleton height={6} />
        <Skeleton width="45%" height={12} />
      </View>
      <SkeletonRows count={4} />
    </View>
  );
}
