import { useLocalSearchParams } from "expo-router";

import { ProjectActivityScreen } from "@/screens/activity/project-activity-screen";

export default function ProjectActivityRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return <ProjectActivityScreen projectId={projectId} />;
}
