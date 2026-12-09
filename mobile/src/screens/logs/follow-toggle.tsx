import { Pressable } from "react-native";

import { StatusDot, Text } from "@/components/ui";
import { useTheme } from "@/theme";

/**
 * Follow = keep loading new lines and stay on the newest one. Three readings:
 * off ("Follow"), on and live ("Following", pulsing because it is genuinely
 * in progress), on but held while the reader scrolls back ("Paused").
 */
export function FollowToggle({ on, live, onPress }: { on: boolean; live: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
      accessibilityLabel="Follow new lines"
      accessibilityValue={{ text: !on ? "Off" : live ? "Following" : "Paused while you read" }}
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
      <StatusDot tone={live ? "info" : "neutral"} pulse={live} size={8} />
      <Text variant="secondary" tone={on ? "ink" : "mute"} style={{ fontFamily: t.font.uiSemi }}>
        {!on ? "Follow" : live ? "Following" : "Paused"}
      </Text>
    </Pressable>
  );
}
