import { useLocalSearchParams } from "expo-router";

import { RevisionsScreen } from "@/screens/revisions/revisions-screen";

export default function RevisionsRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return <RevisionsScreen projectId={projectId} />;
}
