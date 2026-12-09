import { useLocalSearchParams } from "expo-router";

import { ProjectSettingsScreen } from "@/screens/project-settings/project-settings-screen";

export default function ProjectSettingsRoute() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return <ProjectSettingsScreen projectId={projectId} />;
}
