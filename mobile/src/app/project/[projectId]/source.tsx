import { useLocalSearchParams } from "expo-router";

import { SourceScreen } from "@/screens/source/source-screen";

export default function SourceRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return <SourceScreen projectId={projectId} />;
}
