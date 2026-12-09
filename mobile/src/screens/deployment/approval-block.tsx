import { View } from "react-native";

import { ActorDot, TimeAgo } from "@/components/domain";
import { Surface, Text } from "@/components/ui";
import { titleCase } from "@/lib/format";
import type { Deployment } from "@/lib/types";
import { useTheme } from "@/theme";

/**
 * A deployment waiting on a human. Planned, not applied — so it carries the
 * proposed rail. The decision itself lives in the pinned footer.
 */
export function ApprovalBlock({ deployment, envName, canApprove }: { deployment: Deployment; envName: string; /** the caller's role may approve; undefined while the role is still loading */ canApprove: boolean | undefined }) {
  const t = useTheme();
  return (
    <Surface proposed>
      <Text variant="heading">Waiting for approval</Text>
      <Text variant="secondary" tone="mute">
        {`${titleCase(envName)} requires a person to approve before anything changes. Nothing has been applied yet.`}
      </Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.sm }}>
        <ActorDot actor={deployment.actor} />
        <TimeAgo iso={deployment.createdAt} prefix="asked" />
      </View>
      {canApprove === undefined ? null : (
        <Text variant="secondary">{canApprove ? "You can approve or reject it below. Read the timeline first: it is what will run." : "Waiting for an approver. Only an admin can approve a deployment."}</Text>
      )}
    </Surface>
  );
}
