import { View } from "react-native";

import { StatusDot, Text } from "@/components/ui";
import type { HealthState } from "@/lib/types";
import { useTheme } from "@/theme";

import { healthLabel, healthTone } from "./status";

/**
 * Health as a steady dot — it never pulses; pulsing is reserved for work in
 * progress. "Not deployed" is a hollow ring so it cannot be read as a state of
 * something that is running.
 */
export function HealthDot({ state, size = 8, label = false }: { state: HealthState; size?: number; /** show the state's name beside the dot */ label?: boolean }) {
  const t = useTheme();
  const dot =
    state === "not_deployed" ? (
      <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: t.c.inkGhost }} />
    ) : (
      <StatusDot tone={healthTone(state)} size={size} />
    );
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={healthLabel(state)} style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
      {dot}
      {label ? (
        <Text variant="secondary" tone={state === "healthy" || state === "degraded" || state === "down" ? "ink" : "mute"}>
          {healthLabel(state)}
        </Text>
      ) : null}
    </View>
  );
}
