import { View } from "react-native";

import { Skeleton, SkeletonRows } from "@/components/ui";
import { useTheme } from "@/theme";

/** First-load placeholder with the content's own proportions: switcher, hero, the proposed block, two row groups. */
export function ProjectHomeSkeleton() {
  const t = useTheme();
  return (
    <View accessibilityLabel="Loading project" style={{ gap: t.space.xl }}>
      <Skeleton height={40} radius={t.radius.control} />
      <View style={{ gap: t.space.md }}>
        <Skeleton width="45%" height={14} />
        <Skeleton width="35%" height={36} />
        <Skeleton width="60%" height={14} />
        <Skeleton height={44} radius={t.radius.control} />
      </View>
      <Skeleton height={96} radius={t.radius.card} />
      <View style={{ gap: t.space.sm }}>
        <Skeleton width={56} height={12} />
        <SkeletonRows count={4} />
      </View>
      <View style={{ gap: t.space.sm }}>
        <Skeleton width={64} height={12} />
        <SkeletonRows count={5} />
      </View>
    </View>
  );
}
