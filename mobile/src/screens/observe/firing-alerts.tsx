import { BellRing } from "lucide-react-native";
import { View } from "react-native";

import { Callout, PressableScale, Section, Text } from "@/components/ui";
import { plural, timeAgo } from "@/lib/format";
import type { AlertEvent } from "@/lib/types";
import { useTheme } from "@/theme";

const SHOWN = 3;

function alertBody(event: AlertEvent): string {
  const facts = [`Fired ${timeAgo(event.firedAt)}`];
  if (event.acknowledgedAt) facts.push(`acknowledged${event.acknowledgedBy ? ` by ${event.acknowledgedBy.name}` : ""}`);
  if (event.simulated) facts.push("simulated signal");
  return `${event.detail}\n${facts.join(" · ")}`;
}

/** Alert events still firing in this environment. Each opens the alerts screen, where they are acknowledged. */
export function FiringAlerts({ events, onOpen }: { events: AlertEvent[]; onOpen: () => void }) {
  const t = useTheme();
  if (events.length === 0) return null;
  // Unacknowledged first, then newest first.
  const ordered = [...events].sort((a, b) => Number(!!a.acknowledgedAt) - Number(!!b.acknowledgedAt) || b.firedAt.localeCompare(a.firedAt));
  const rest = ordered.length - SHOWN;

  return (
    <Section title={`${plural(ordered.length, "alert")} firing`} action={{ label: "Open alerts", onPress: onOpen }}>
      <View style={{ gap: t.space.sm }}>
        {ordered.slice(0, SHOWN).map((event) => (
          <PressableScale key={event.id} onPress={onOpen} accessibilityLabel={`${event.summary}. ${event.detail} Opens alerts.`}>
            <Callout tone="warn" icon={BellRing} title={event.summary} body={alertBody(event)} />
          </PressableScale>
        ))}
        {rest > 0 ? (
          <Text variant="meta" tone="faint">
            {`${plural(rest, "more alert")} firing — see Alerts.`}
          </Text>
        ) : null}
      </View>
    </Section>
  );
}
