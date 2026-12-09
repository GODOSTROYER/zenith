import { useLocalSearchParams } from "expo-router";

import { CostScreen } from "@/screens/cost/cost-screen";

export default function CostRoute() {
  const { projectId, environmentId } = useLocalSearchParams<{ projectId: string; environmentId?: string }>();
  return <CostScreen projectId={projectId} environmentId={environmentId} />;
}
