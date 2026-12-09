import { View } from "react-native";

import { Skeleton, SkeletonRows } from "@/components/ui";
import { useTheme } from "@/theme";

/** First load of a plan: the shape of the summary, the cost figure and the change list. */
export function PlanSkeleton() {
  const t = useTheme();
  return (
    <View accessibilityLabel="Working out the plan" style={{ gap: t.space.xl }}>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width="56%" height={22} />
        <Skeleton width="40%" />
      </View>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width="34%" height={12} />
        <Skeleton width="46%" height={44} />
        <Skeleton width="52%" height={22} />
      </View>
      <SkeletonRows count={4} />
    </View>
  );
}
