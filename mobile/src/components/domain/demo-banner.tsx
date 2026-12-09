import { FlaskConical } from "lucide-react-native";
import { View } from "react-native";

import { Icon, Text } from "@/components/ui";
import { useTheme } from "@/theme";

/**
 * Persistent reminder that the demo workspace is sample data with a simulated
 * engine. A slim strip on the chrome — present on every screen, never loud:
 * no status colour, no vermilion, nothing to dismiss.
 */
export function DemoBanner({ inset = false }: { /** a rounded strip for use inside padded content, instead of edge to edge under the header */ inset?: boolean }) {
  const t = useTheme();
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel="Demo workspace. Sample data with a simulated engine; nothing here touches a real cloud."
      style={[
        {
          alignSelf: "stretch",
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: t.space.sm,
          minHeight: 28,
          paddingHorizontal: t.space.gutter,
          paddingVertical: t.space.xs,
        },
        inset
          ? { backgroundColor: t.c.well, borderRadius: t.radius.control, borderCurve: "continuous", paddingHorizontal: t.space.md }
          : { backgroundColor: t.c.chrome, borderBottomWidth: 1, borderBottomColor: t.c.rule },
      ]}>
      <Icon icon={FlaskConical} tone="faint" size={12} strokeWidth={2} />
      <Text variant="meta" tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
        <Text variant="meta" tone="mute" style={{ fontFamily: t.font.uiSemi }}>
          Demo workspace
        </Text>
        {" · sample data, simulated engine"}
      </Text>
    </View>
  );
}
