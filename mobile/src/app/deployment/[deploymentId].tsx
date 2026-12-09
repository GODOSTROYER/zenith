import { useLocalSearchParams } from "expo-router";

import { DeploymentScreen } from "@/screens/deployment/deployment-screen";

/** Live progress, then the "Live." panel, then the durable record of one deployment. */
export default function DeploymentRoute() {
  const { deploymentId } = useLocalSearchParams<{ deploymentId: string }>();
  // Keyed: the "opened as" status and the one celebration belong to one deployment.
  return <DeploymentScreen key={deploymentId} deploymentId={deploymentId} />;
}
