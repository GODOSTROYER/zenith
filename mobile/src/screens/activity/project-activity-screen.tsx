import { Stack } from "expo-router";

import { Text } from "@/components/ui";
import { useBootstrap } from "@/lib/queries";

import { ActivityFeed } from "./activity-feed";

/** One project's audit trail, across every environment. */
export function ProjectActivityScreen({ projectId }: { projectId: string }) {
  const boot = useBootstrap();
  const project = boot.data?.projects.find((candidate) => candidate.id === projectId);

  return (
    <>
      <Stack.Screen options={{ title: "Activity" }} />
      <ActivityFeed
        projectId={projectId}
        header={
          project ? (
            <Text variant="secondary" tone="mute">
              {`${project.name} · every environment`}
            </Text>
          ) : undefined
        }
      />
    </>
  );
}
