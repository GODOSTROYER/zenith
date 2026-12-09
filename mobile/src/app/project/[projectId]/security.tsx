import { useLocalSearchParams } from "expo-router";

import { SecurityScreen } from "@/screens/security/security-screen";

export default function SecurityRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return <SecurityScreen projectId={projectId} />;
}
