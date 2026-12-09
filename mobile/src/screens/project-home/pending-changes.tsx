import { useRouter } from "expo-router";
import { Check } from "lucide-react-native";
import { View } from "react-native";

import { Button, Icon, Surface, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { Environment, Role } from "@/lib/types";
import { useTheme } from "@/theme";

import type { EnvironmentStatus } from "./environment-status";

export interface PendingChangesProps {
  projectId: string;
  environment: Environment;
  /** changes in the working manifest this environment has not deployed */
  count: number;
  status: EnvironmentStatus;
  role: Role | null | undefined;
}

/**
 * The signature: what is planned but not applied carries the vermilion rail,
 * with the one action that moves it forward. With nothing pending it steps
 * back to a single quiet line.
 */
export function PendingChanges({ projectId, environment, count, status, role }: PendingChangesProps) {
  const t = useTheme();
  const router = useRouter();

  if (count <= 0) {
    // While a deployment moves, the hero is already saying what matters.
    if (status.busy) return null;
    const deployed = !!status.liveRevision || !!environment.deployedRevisionId;
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
        {deployed ? <Icon icon={Check} tone="faint" size={16} /> : null}
        <Text variant="secondary" tone="mute" style={{ flex: 1 }}>
          {deployed ? "Up to date with the working manifest." : "The working manifest has nothing to deploy yet."}
        </Text>
      </View>
    );
  }

  const blocked =
    role === "viewer"
      ? "Viewers can't deploy. Ask an admin or editor to review this plan."
      : status.phase === "awaiting_approval"
        ? `A deployment to ${environment.name} is waiting for approval. Decide that one first.`
        : status.busy
          ? `A deployment to ${environment.name} is in progress. Plan again when it lands.`
          : undefined;

  return (
    <Surface proposed>
      <View style={{ gap: t.space.xs }}>
        <Text variant="heading" tabular>
          {`${plural(count, "change")} not yet deployed to ${environment.name}`}
        </Text>
        <Text variant="secondary" tone="mute">
          Read what would change, what it costs and what it risks before anything applies.
        </Text>
      </View>
      <Button title="Review plan" full disabled={!!blocked} disabledReason={blocked} onPress={() => router.push(routes.deploy(projectId, environment.id))} testID="project-home-review-plan" />
    </Surface>
  );
}
