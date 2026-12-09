import { useLocalSearchParams } from "expo-router";

import { ProjectHomeScreen } from "@/screens/project-home/project-home-screen";

export default function ProjectHomeRoute() {
  const { projectId, environmentId } = useLocalSearchParams<{ projectId: string; environmentId?: string }>();
  return <ProjectHomeScreen projectId={projectId} environmentId={environmentId} />;
}
