import { useRouter } from "expo-router";
import { BellRing } from "lucide-react-native";

import { IconTile, Row, RowGroup } from "@/components/ui";
import { plural } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { AlertEvent } from "@/lib/types";

/**
 * Shown only while an alert for the selected environment is firing and nobody
 * has acknowledged it — the reason someone may have opened the app at all.
 */
export function FiringAlerts({ events }: { events: AlertEvent[] }) {
  const router = useRouter();
  const first = events[0];
  if (!first) return null;
  const urgent = events.some((event) => event.severity === "high");
  const rest = events.length > 1 ? ` · and ${events.length - 1} more` : "";
  return (
    <RowGroup>
      <Row
        title={`${plural(events.length, "alert")} firing`}
        subtitle={`${first.simulated ? "Simulated · " : ""}${first.summary}${rest}`}
        leading={<IconTile icon={BellRing} tone={urgent ? "err" : "warn"} />}
        onPress={() => router.push(routes.alerts())}
      />
    </RowGroup>
  );
}
