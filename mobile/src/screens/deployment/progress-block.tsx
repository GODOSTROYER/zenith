import { View } from "react-native";

import { PhaseTimeline } from "@/components/domain";
import { ProgressBar, StatusDot, Text } from "@/components/ui";
import type { Deployment } from "@/lib/types";
import { useTheme } from "@/theme";

import { phaseLine, settledCount } from "./deployment-copy";

/**
 * A deployment in flight. Focal element: the phase timeline. Above it, one
 * sentence for what is happening and how far along it is.
 */
export function ProgressBlock({ deployment, simulated, streaming }: { deployment: Deployment; simulated: boolean; /** the live event stream is open */ streaming: boolean }) {
  const t = useTheme();
  const total = deployment.steps.length;
  const settled = settledCount(deployment.steps);

  return (
    <View style={{ gap: t.space.lg }}>
      <Text variant="body" accessibilityLiveRegion="polite">
        {phaseLine(deployment, simulated)}
      </Text>
      <View style={{ gap: t.space.sm }}>
        <View accessible accessibilityRole="progressbar" accessibilityLabel="Deployment progress" accessibilityValue={{ min: 0, max: Math.max(total, 1), now: settled }}>
          <ProgressBar value={total === 0 ? 0 : settled / total} tone="info" />
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md }}>
          <Text variant="meta" tone="mute" tabular>
            {total === 0 ? "Steps appear once the plan is ready." : `${settled} of ${total} steps`}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
            <StatusDot tone={streaming ? "info" : "neutral"} pulse={streaming} size={6} />
            <Text variant="meta" tone="faint">
              {streaming ? "Live" : "Refreshing every few seconds"}
            </Text>
          </View>
        </View>
      </View>
      {total > 0 ? <PhaseTimeline steps={deployment.steps} /> : null}
    </View>
  );
}
