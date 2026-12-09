import { View } from "react-native";

import { Skeleton, SkeletonRows } from "@/components/ui";
import { useTheme } from "@/theme";

/** First-load placeholder in the shape of the screen: posture sentence, filters, findings. */
export function SecuritySkeleton() {
  const t = useTheme();
  return (
    <View accessibilityLabel="Loading security findings" style={{ gap: t.space.xl }}>
      <View style={{ gap: t.space.md }}>
        <Skeleton width="80%" height={32} radius={t.radius.control} />
        <Skeleton width="65%" height={12} />
      </View>
      <Skeleton width="70%" height={32} radius={t.radius.pill} />
      <SkeletonRows count={3} />
    </View>
  );
}
