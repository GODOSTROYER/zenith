import { Pressable } from "react-native";

import { StatusDot, Text } from "@/components/ui";
import { useTheme } from "@/theme";

/**
 * Follow = keep loading new lines and stay on the newest one. The dot pulses
 * while it is on, because something is then genuinely in progress.
 */
export function FollowToggle({ on, onPress }: { on: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel="Follow new lines"
      onPress={onPress}
      hitSlop={{ top: 5, bottom: 5 }}
      style={({ pressed }) => ({
        height: 34,
        paddingHorizontal: t.space.md,
        borderRadius: t.radius.pill,
        borderWidth: 1,
        borderColor: on ? t.c.ink : t.c.controlRule,
        flexDirection: "row",
        alignItems: "center",
        gap: t.space.sm,
        backgroundColor: pressed ? t.c.press : "transparent",
      })}>
      <StatusDot tone={on ? "info" : "neutral"} pulse={on} size={8} />
      <Text variant="secondary" tone={on ? "ink" : "mute"} style={{ fontFamily: t.font.uiSemi }}>
        {on ? "Following" : "Follow"}
      </Text>
    </Pressable>
  );
}
