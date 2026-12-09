import { useLocalSearchParams } from "expo-router";

import { ConnectionScreen } from "@/screens/connection/connection-screen";

export default function ConnectionRoute() {
  const { connectionId } = useLocalSearchParams<{ connectionId: string }>();
  return <ConnectionScreen connectionId={connectionId} />;
}
