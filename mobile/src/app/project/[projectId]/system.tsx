import { useLocalSearchParams } from "expo-router";

import { SystemMapScreen } from "@/screens/system-map/system-map-screen";

/** The living system map of a project, read against one of its environments. */
export default function SystemRoute() {
  const { projectId, environmentId } = useLocalSearchParams<{ projectId: string; environmentId?: string }>();
  return <SystemMapScreen key={projectId} projectId={projectId} environmentId={environmentId || undefined} />;
}
