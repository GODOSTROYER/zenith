import { View } from "react-native";

import { HealthDot, SimulatedChip } from "@/components/domain";
import { ErrorNote, KeyValue, Section, Skeleton, Surface, Text } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import type { Environment, EnvironmentHealth } from "@/lib/types";
import { serviceHealthState } from "@/screens/system-map/graph-model";
import { useTheme } from "@/theme";

export interface ServiceHealthProps {
  serviceId: string;
  environment: Environment | undefined;
  /** the service is not in the revision the environment runs */
  isNew: boolean;
  health: EnvironmentHealth | undefined;
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
}

/** How one service is doing in the chosen environment: state, replicas ready, latency of the last check. */
export function ServiceHealth({ serviceId, environment, isNew, health, loading, error, onRetry }: ServiceHealthProps) {
  const t = useTheme();

  if (!environment) {
    return (
      <Section title="Health">
        <Text variant="secondary" tone="mute">
          This project has no environment yet, so there is no health to read.
        </Text>
      </Section>
    );
  }

  let body;
  if (health) {
    const entry = health.services.find((service) => service.serviceId === serviceId);
    const state = serviceHealthState(serviceId, health, !!environment.deployedRevisionId, isNew) ?? "unknown";
    body = (
      <Surface>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md }}>
          <HealthDot state={state} size={t.space.sm + t.space.hair} label />
          {health.simulated ? <SimulatedChip /> : null}
        </View>
        {state === "not_deployed" ? (
          <Text variant="secondary" tone="mute">
            {environment.deployedRevisionId ? `This service is not in the revision ${environment.name} runs. The next deploy there creates it.` : `Nothing is deployed to ${environment.name} yet, so this service is not running there.`}
          </Text>
        ) : entry ? (
          <View>
            <KeyValue label="Replicas ready" value={`${entry.readyReplicas} of ${entry.desiredReplicas}`} mono valueTone={entry.readyReplicas < entry.desiredReplicas ? "warn" : "ink"} />
            {entry.latencyMs === undefined ? null : <KeyValue label="Latency, last check" value={`${Math.round(entry.latencyMs)} ms`} mono />}
            <KeyValue label="Checked" value={timeAgo(health.checkedAt)} />
          </View>
        ) : (
          <Text variant="secondary" tone="mute">
            {`${environment.name} reported no health for this service. It may not be part of the revision running there.`}
          </Text>
        )}
        {entry?.note ? (
          <Text variant="secondary" tone="mute" selectable>
            {entry.note}
          </Text>
        ) : null}
      </Surface>
    );
  } else if (error) {
    body = <ErrorNote error={error} title="Health could not be read" onRetry={onRetry} />;
  } else if (loading) {
    body = (
      <Surface>
        <Skeleton width="40%" />
        <Skeleton width="70%" height={t.space.md} />
      </Surface>
    );
  } else {
    body = null;
  }

  return <Section title={`Health on ${environment.name}`}>{body}</Section>;
}
