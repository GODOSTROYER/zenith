import { Stack } from "expo-router";

import { useBootstrap } from "@/lib/queries";
import { useAlertsRefresh } from "@/screens/alerts/use-alerts-refresh";

import { ActivityFeed } from "./activity-feed";
import { InboxStrip } from "./inbox-strip";

/** The Activity tab: what is waiting on you, then everything that happened across the workspace. */
export function ActivityScreen() {
  const boot = useBootstrap();
  const projectIds = boot.data?.projects.map((project) => project.id);
  // The inbox's alert count: fresh on focus and on pull, without a timer per project.
  const refreshAlerts = useAlertsRefresh(projectIds ?? []);

  return (
    <>
      <Stack.Screen options={{ title: "Activity" }} />
      <ActivityFeed header={<InboxStrip projectIds={projectIds} />} onRefresh={refreshAlerts} />
    </>
  );
}
