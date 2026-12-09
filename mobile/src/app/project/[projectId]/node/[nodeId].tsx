import { useLocalSearchParams } from "expo-router";

import { NodeInspectorScreen } from "@/screens/node-inspector/node-inspector-screen";

/** Sheet: one service, resource or route of the system, explained. */
export default function NodeRoute() {
  const { projectId, nodeId, environmentId } = useLocalSearchParams<{ projectId: string; nodeId: string; environmentId?: string }>();
  return <NodeInspectorScreen key={`${projectId}:${nodeId}`} projectId={projectId} nodeId={nodeId} environmentId={environmentId || undefined} />;
}
