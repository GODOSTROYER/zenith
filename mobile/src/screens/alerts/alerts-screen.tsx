import { Stack } from "expo-router";

import { useBootstrap } from "@/lib/queries";

import { AlertsCollector } from "./alerts-collector";
import { AlertsList } from "./alerts-list";

/** Alerts across every project of the workspace. */
export function AlertsScreen() {
  const boot = useBootstrap();
  const projectIds = (boot.data?.projects ?? []).map((project) => project.id);

  return (
    <>
      <Stack.Screen options={{ title: "Alerts" }} />
      <AlertsCollector projectIds={projectIds}>{(results) => <AlertsList results={results} />}</AlertsCollector>
    </>
  );
}
