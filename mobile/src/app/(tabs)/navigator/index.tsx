import { useLocalSearchParams } from "expo-router";

import { NavigatorScreen } from "@/screens/navigator/navigator-screen";

export default function NavigatorRoute() {
  const { projectId } = useLocalSearchParams<{ projectId?: string }>();
  return <NavigatorScreen projectId={projectId} />;
}
