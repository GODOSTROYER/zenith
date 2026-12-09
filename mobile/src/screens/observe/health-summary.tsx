import { useEffect, useState } from "react";
import { View } from "react-native";

import { EnvChip, HealthDot, RevisionTag, SimulatedChip } from "@/components/domain";
import { Text } from "@/components/ui";
import type { Environment, EnvironmentHealth } from "@/lib/types";
import { useTheme } from "@/theme";

import { checkedAgo, healthSentence } from "./observe-format";

/** Re-reads the clock on its own so the rest of the screen (charts included) does not re-render with it. */
function CheckedAgo({ iso }: { iso: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(tick);
  }, []);
  return (
    <Text variant="meta" tone="faint" tabular>
      {checkedAgo(iso, Math.max(now, new Date(iso).getTime()))}
    </Text>
  );
}

/**
 * The focal element of Observe: one sentence that answers "is it healthy",
 * then where that was measured (environment, revision, region), how fresh it
 * is, and whether the signal is real.
 */
export function HealthSummary({ health, environment, revisionNumber }: { health: EnvironmentHealth; environment: Environment; revisionNumber: number | undefined }) {
  const t = useTheme();
  const { headline, detail } = healthSentence(health);

  return (
    <View style={{ gap: t.space.md }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: t.space.md }}>
        <View style={{ height: t.type.title.lineHeight, justifyContent: "center" }}>
          <HealthDot state={health.state} size={12} />
        </View>
        <Text variant="title" accessibilityRole="header" style={{ flex: 1 }}>
          {headline}
        </Text>
      </View>
      {detail ? (
        <Text variant="body" tone="mute" selectable>
          {detail}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.sm }}>
        <EnvChip name={environment.name} envClass={environment.class} />
        {revisionNumber === undefined ? null : <RevisionTag number={revisionNumber} />}
        <Text variant="meta" tone="faint">
          {environment.region}
        </Text>
        <Text variant="meta" tone="ghost">
          ·
        </Text>
        <CheckedAgo iso={health.checkedAt} />
        {health.simulated ? <SimulatedChip /> : null}
      </View>
      {health.simulated ? (
        <Text variant="secondary" tone="mute">
          Sandbox signals are simulated.
        </Text>
      ) : null}
    </View>
  );
}
