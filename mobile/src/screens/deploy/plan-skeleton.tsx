import { View } from "react-native";

import { Skeleton, SkeletonRows } from "@/components/ui";
import { useTheme } from "@/theme";

/** First load of a plan: the shape of the summary, the cost figure and the change list. */
export function PlanSkeleton() {
  const t = useTheme();
  return (
    <View accessibilityLabel="Working out the plan" style={{ gap: t.space.xl }}>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width="56%" height={t.type.heading.lineHeight} />
        <Skeleton width="40%" />
      </View>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width="34%" height={t.type.label.lineHeight} />
        <Skeleton width="46%" height={t.type.figure.lineHeight} />
        <Skeleton width="52%" height={t.type.heading.lineHeight} />
      </View>
      <SkeletonRows count={4} />
    </View>
  );
}
