import { ChevronRight } from "lucide-react-native";
import { Pressable } from "react-native";

import { Icon, Text } from "@/components/ui";
import { useTheme } from "@/theme";

/** An inline way onward (to a run, a deployment). Highlights like a row; never looks like an action. */
export function LinkRow({ label, onPress, accessibilityLabel }: { label: string; onPress: () => void; accessibilityLabel?: string }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: t.hit,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        gap: t.space.sm,
        // the highlight reaches past the text so the row reads as one target
        marginHorizontal: -t.space.sm,
        paddingHorizontal: t.space.sm,
        borderRadius: t.radius.chip,
        borderCurve: "continuous",
        backgroundColor: pressed ? t.c.press : "transparent",
      })}>
      <Text variant="secondary" style={{ fontFamily: t.font.uiSemi }}>
        {label}
      </Text>
      <Icon icon={ChevronRight} tone="ghost" size={16} strokeWidth={2} />
    </Pressable>
  );
}
