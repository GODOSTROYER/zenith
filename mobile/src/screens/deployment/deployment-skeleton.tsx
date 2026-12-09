import { View } from "react-native";

import { Skeleton, SkeletonRows } from "@/components/ui";
import { useTheme } from "@/theme";

/** First load of a deployment: the header block, then the timeline. */
export function DeploymentSkeleton() {
  const t = useTheme();
  return (
    <View accessibilityLabel="Loading the deployment" style={{ gap: t.space.xl }}>
      <View style={{ gap: t.space.md }}>
        <Skeleton width="64%" height={t.type.heading.lineHeight} />
        <Skeleton width="88%" />
        <Skeleton width="48%" />
      </View>
      <SkeletonRows count={4} />
    </View>
  );
}
