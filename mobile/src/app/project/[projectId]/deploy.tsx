import { useLocalSearchParams } from "expo-router";

import { DeployScreen } from "@/screens/deploy/deploy-screen";

/** Modal: review the plan for an environment (or a rollback to `rollbackTo`), then confirm. */
export default function DeployRoute() {
  const { projectId, environmentId, rollbackTo } = useLocalSearchParams<{ projectId: string; environmentId?: string; rollbackTo?: string }>();
  return <DeployScreen key={`${projectId}:${environmentId}:${rollbackTo ?? ""}`} projectId={projectId} environmentId={environmentId || undefined} rollbackTo={rollbackTo || undefined} />;
}
