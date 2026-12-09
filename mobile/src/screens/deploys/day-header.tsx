import { View } from "react-native";

import { Text } from "@/components/ui";
import { useTheme } from "@/theme";

/** Sticky day label of the deploy ledger. Opaque, so rows pass underneath it. */
export function DayHeader({ label, count }: { label: string; count: number }) {
  const t = useTheme();
  return (
    <View
      accessibilityRole="header"
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: t.space.md,
        backgroundColor: t.c.ground,
        paddingHorizontal: t.space.gutter,
        paddingTop: t.space.lg,
        paddingBottom: t.space.sm,
        borderBottomWidth: 1,
        borderBottomColor: t.c.rule,
      }}>
      <Text variant="label" tone="faint">
        {label}
      </Text>
      <Text variant="monoSmall" tone="faint" tabular>
        {count}
      </Text>
    </View>
  );
}
