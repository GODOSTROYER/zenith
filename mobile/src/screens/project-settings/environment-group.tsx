import { View } from "react-native";

import { EnvChip, ProviderBadge } from "@/components/domain";
import { Divider, KeyValue, Row, Skeleton, StatusDot, Surface, Text } from "@/components/ui";
import { rev, titleCase, usd } from "@/lib/format";
import type { CloudConnection, Environment, ProviderInfo } from "@/lib/types";
import { useTheme } from "@/theme";

import { connectionStatus, connectionTone } from "./settings-labels";

export interface EnvironmentGroupProps {
  environment: Environment;
  /** number of the revision this environment runs, when the revision list names it */
  deployedRevision?: number;
  /** undefined while the workspace's connections are still loading */
  connections: CloudConnection[] | undefined;
  /** true when the connections request failed and there is nothing to show */
  connectionsFailed: boolean;
  providers: ProviderInfo[];
  onOpenConnection: (connectionId: string) => void;
}

/** One environment: where it runs, through which connection, and the policy that guards it. */
export function EnvironmentGroup({ environment, deployedRevision, connections, connectionsFailed, providers, onOpenConnection }: EnvironmentGroupProps) {
  const t = useTheme();
  const connection = connections?.find((candidate) => candidate.id === environment.connectionId);
  const provider = connection ? providers.find((candidate) => candidate.id === connection.provider) : undefined;
  const { policies } = environment;
  const classLabel = titleCase(environment.class);

  return (
    <Surface padded={false}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, paddingHorizontal: t.space.lg, paddingVertical: t.space.md }}>
        <EnvChip name={environment.name} envClass={environment.class} />
        {environment.class !== "production" && classLabel.toLowerCase() !== environment.name.toLowerCase() ? (
          <Text variant="meta" tone="faint">
            {classLabel}
          </Text>
        ) : null}
        <View style={{ flex: 1 }} />
        <Text variant="mono" tone="mute" selectable>
          {environment.region}
        </Text>
      </View>
      <Divider />

      {connection ? (
        <Row
          title={connection.label}
          subtitle={`${provider?.displayName ?? titleCase(connection.provider)} · ${connectionStatus(connection)}`}
          leading={<StatusDot tone={connectionTone(connection)} />}
          trailing={provider ? <ProviderBadge provider={provider.id} availability={provider.availability} /> : undefined}
          onPress={() => onOpenConnection(connection.id)}
        />
      ) : connections === undefined && !connectionsFailed ? (
        <View style={{ minHeight: 52, justifyContent: "center", gap: t.space.sm, paddingHorizontal: t.space.lg, paddingVertical: t.space.md }}>
          <Skeleton width="45%" />
          <Skeleton width="30%" height={12} />
        </View>
      ) : (
        <Row
          title="Connection"
          subtitle={connectionsFailed ? "Connections did not load. Pull down to try again." : "This environment's connection is not in this workspace any more. Reconnect it on the web."}
          chevron={false}
        />
      )}
      <Divider />

      <View style={{ paddingHorizontal: t.space.lg, paddingVertical: t.space.md }}>
        <KeyValue label="Deployed revision" value={deployedRevision !== undefined ? rev(deployedRevision) : environment.deployedRevisionId ? "Deployed" : "Not deployed"} mono={deployedRevision !== undefined} />
        <KeyValue label="Base domain" value={environment.baseDomain} mono />
        <KeyValue label="Approval before a deploy" value={policies.approvalRequired ? "Required" : "Not required"} />
        <KeyValue label="Monthly budget" value={policies.budgetUsdMonthly === undefined ? "No budget set" : `${usd(policies.budgetUsdMonthly)} / mo`} />
        <KeyValue label="Deleting stateful resources" value={policies.allowStatefulDeletion ? "Allowed" : "Blocked"} />
      </View>
    </Surface>
  );
}
