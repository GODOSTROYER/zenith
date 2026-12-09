import { View } from "react-native";

import { Divider, Skeleton } from "@/components/ui";
import { useTheme } from "@/theme";

/**
 * The Overview's first load, in the shape of what is coming: the band, the
 * project ledger, the activity trail. The sky itself is not drawn here — it
 * appears with the sentence, when there is something to arrive at.
 */
export function OverviewSkeleton() {
  const t = useTheme();
  // The status band with a two-line sentence: padding, two title lines, the fact line.
  const band = t.space.xl + t.type.title.lineHeight * 2 + t.space.sm + t.type.secondary.lineHeight + t.space.huge;

  return (
    <View accessibilityRole="progressbar" accessibilityLabel="Loading the overview" style={{ gap: t.space.xxl }}>
      <Skeleton width="100%" height={band} radius={0} />

      <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.sm }}>
        <Skeleton width="22%" height={t.space.md} />
        <View>
          {(["44%", "58%", "38%"] as const).map((width) => (
            <View key={width}>
              <Divider />
              <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md, paddingVertical: t.space.md }}>
                <View style={{ flex: 1, gap: t.space.sm }}>
                  <Skeleton width={width} />
                  <Skeleton width="68%" height={t.space.md} />
                </View>
                <Skeleton width={t.space.xxxl} height={t.space.md} />
              </View>
            </View>
          ))}
          <Divider />
        </View>
      </View>

      <View style={{ paddingHorizontal: t.space.gutter, gap: t.space.sm }}>
        <Skeleton width="34%" height={t.space.md} />
        <View>
          {(["72%", "58%", "66%", "49%"] as const).map((width) => (
            <View key={width}>
              <Divider />
              <View style={{ gap: t.space.sm, paddingVertical: t.space.md }}>
                <Skeleton width={width} height={t.space.md} />
                <Skeleton width="34%" height={t.space.sm} />
              </View>
            </View>
          ))}
          <Divider />
        </View>
      </View>
    </View>
  );
}
