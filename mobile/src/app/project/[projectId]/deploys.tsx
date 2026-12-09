import { useLocalSearchParams } from "expo-router";

import { DeploysScreen } from "@/screens/deploys/deploys-screen";

export default function DeploysRoute() {
  const { projectId, environmentId } = useLocalSearchParams<{ projectId: string; environmentId?: string }>();
  return <DeploysScreen projectId={projectId} environmentId={environmentId} />;
}
