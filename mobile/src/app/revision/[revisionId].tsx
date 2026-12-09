import { useLocalSearchParams } from "expo-router";

import { RevisionScreen } from "@/screens/revision/revision-screen";

export default function RevisionRoute() {
  const { revisionId } = useLocalSearchParams<{ revisionId: string }>();
  return <RevisionScreen revisionId={revisionId} />;
}
