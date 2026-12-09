import { useRouter } from "expo-router";
import { Bell, ClipboardCheck } from "lucide-react-native";
import type { ReactNode } from "react";
import { View } from "react-native";

import { Chip, Icon, Row, RowGroup, Section, type StatusTone } from "@/components/ui";
import { useApprovals } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { firingTone, isOpen } from "@/screens/alerts/alert-model";
import { AlertsCollector, type ProjectAlerts } from "@/screens/alerts/alerts-collector";

/**
 * The two things that can be waiting on a person: approvals and alerts. Each
 * row is quiet until there is a count worth showing; then the count is the one
 * coloured thing on it.
 */
export function InboxStrip({ projectIds }: { /** undefined until the workspace's projects are known */ projectIds: string[] | undefined }) {
  const router = useRouter();
  const approvals = useApprovals();
  const waiting = approvals.data?.length;

  return (
    <Section title="Inbox">
      <RowGroup>
        <Row
          title="Approvals"
          leading={<Icon icon={ClipboardCheck} tone="mute" />}
          value={waiting === 0 ? "Nothing waiting" : waiting === undefined && approvals.error ? "Couldn't load" : undefined}
          // vermilion: a decision is waiting on someone
          trailing={waiting ? <Count label={`${waiting} waiting`} tone="signal" /> : undefined}
          onPress={() => router.push(routes.approvals())}
        />
        <AlertsCollector projectIds={projectIds ?? []}>{(results) => <AlertsRow results={results} ready={projectIds !== undefined} />}</AlertsCollector>
      </RowGroup>
    </Section>
  );
}

function AlertsRow({ results, ready }: { results: ProjectAlerts[]; ready: boolean }) {
  const router = useRouter();
  const loaded = results.filter((r) => r.loaded);
  const settled = ready && results.every((r) => !r.isPending);
  const open = loaded.flatMap((r) => r.events).filter(isOpen);
  // A count is only honest once every project has answered; a partial "nothing firing" is not.
  const complete = settled && loaded.length === results.length;
  const value = open.length > 0 || !settled ? undefined : complete ? "Nothing firing" : "Couldn't load";

  return (
    <Row
      title="Alerts"
      leading={<Icon icon={Bell} tone="mute" />}
      value={value}
      // calm unless something nobody has acknowledged is medium or high
      trailing={open.length > 0 ? <Count label={`${open.length} firing`} tone={firingTone(open)} /> : undefined}
      onPress={() => router.push(routes.alerts())}
    />
  );
}

/** A count chip, centred in the row (chips align to the start by default). */
function Count({ label, tone }: { label: string; tone: StatusTone }): ReactNode {
  return (
    <View style={{ alignSelf: "center" }}>
      <Chip label={label} tone={tone} />
    </View>
  );
}
