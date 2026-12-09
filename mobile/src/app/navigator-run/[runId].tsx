import { useLocalSearchParams } from "expo-router";

import { NavigatorRunScreen } from "@/screens/navigator-run/navigator-run-screen";

export default function NavigatorRunRoute() {
  const { runId } = useLocalSearchParams<{ runId: string }>();
  return <NavigatorRunScreen runId={runId} />;
}
