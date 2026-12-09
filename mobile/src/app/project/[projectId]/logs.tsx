import { useLocalSearchParams } from "expo-router";

import { LogsScreen } from "@/screens/logs/logs-screen";

export default function LogsRoute() {
  const { projectId, environmentId, serviceId } = useLocalSearchParams<{ projectId: string; environmentId?: string; serviceId?: string }>();
  return <LogsScreen projectId={projectId} environmentId={environmentId} serviceId={serviceId} />;
}
