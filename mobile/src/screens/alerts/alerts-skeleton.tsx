import { View } from "react-native";

import { Divider, Skeleton } from "@/components/ui";
import { useTheme } from "@/theme";

/** First-load placeholder in the shape of the alert list: chip, summary, detail, context. */
export function AlertsSkeleton() {
  const t = useTheme();
  return (
    <View accessibilityLabel="Loading alerts" style={{ paddingTop: t.space.lg }}>
      {[0, 1, 2].map((index) => (
        <View key={index}>
          {index > 0 ? <Divider inset={t.space.gutter} /> : null}
          <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.lg, gap: t.space.md }}>
            <Skeleton width={112} height={22} />
            <Skeleton width="72%" />
            <Skeleton width="92%" height={12} />
            <Skeleton width="40%" height={12} />
          </View>
        </View>
      ))}
    </View>
  );
}
