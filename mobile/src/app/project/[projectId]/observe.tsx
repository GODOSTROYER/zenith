import { useLocalSearchParams } from "expo-router";

import { ObserveScreen } from "@/screens/observe/observe-screen";

export default function ObserveRoute() {
  const { projectId, environmentId } = useLocalSearchParams<{ projectId: string; environmentId?: string }>();
  return <ObserveScreen projectId={projectId} environmentId={environmentId} />;
}
