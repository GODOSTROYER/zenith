import { View } from "react-native";

import { DeployStatusPill, EnvChip, TimeAgo } from "@/components/domain";
import { Text } from "@/components/ui";
import type { Deployment, Environment } from "@/lib/types";
import { useTheme } from "@/theme";

/** When the latest deployment last moved: finished, else started, else requested. */
const deploymentMoment = (deployment: Deployment) => deployment.endedAt ?? deployment.startedAt ?? deployment.createdAt;

/**
 * One environment of a project, as a ledger line: which environment, the state
 * of its latest deployment, and when that was. The chip sits in a fixed column
 * so the states of sandbox, staging and production read down one edge.
 */
export function EnvironmentLine({ environment, deployment }: { environment: Environment; deployment: Deployment | undefined }) {
  const t = useTheme();
  return (
    <View style={{ minHeight: t.hit, flexDirection: "row", alignItems: "center", gap: t.space.sm, borderTopWidth: 1, borderTopColor: t.c.rule }}>
      <View style={{ minWidth: t.space.huge * 2 }}>
        <EnvChip name={environment.name} envClass={environment.class} />
      </View>
      {deployment ? (
        <View style={{ flexShrink: 1 }}>
          <DeployStatusPill status={deployment.status} />
        </View>
      ) : (
        <Text variant="meta" tone="faint">
          {/* A deployed revision without a deployment record is still deployed; say only what is known. */}
          {environment.deployedRevisionId ? "Deployed" : "Not deployed"}
        </Text>
      )}
      <View style={{ flex: 1 }} />
      {deployment ? <TimeAgo iso={deploymentMoment(deployment)} /> : null}
    </View>
  );
}
