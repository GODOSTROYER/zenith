import { Activity, ScrollText } from "lucide-react-native";
import { View } from "react-native";

import { nodeKindLabel } from "@/components/domain";
import { Icon, KeyValue, Row, RowGroup, Section, Surface } from "@/components/ui";
import type { Environment, EnvironmentHealth, Role, Service } from "@/lib/types";

import { sourceLabel } from "./explain";
import { ServiceEnvironment } from "./service-environment";
import { ServiceHealth } from "./service-health";
import { ServiceScale } from "./service-scale";

export interface ServiceInspectorProps {
  projectId: string;
  service: Service;
  environment: Environment | undefined;
  health: { data: EnvironmentHealth | undefined; loading: boolean; error: Error | null; retry: () => void };
  role: Role | null | undefined;
  /** the service is not in the revision the environment runs */
  isNew: boolean;
  /** how the service differs from what the environment runs, in words */
  difference?: string;
  onReviewPlan?: () => void;
  onOpenLogs?: () => void;
  onOpenMetrics?: () => void;
}

/** A service: is it healthy, what is it made of, how is it scaled, what does it read from its environment. */
export function ServiceInspector({ projectId, service, environment, health, role, isNew, difference, onReviewPlan, onOpenLogs, onOpenMetrics }: ServiceInspectorProps) {
  const noEnvironment = "This project has no environment yet.";
  return (
    <>
      <ServiceHealth serviceId={service.id} environment={environment} isNew={isNew} health={health.data} loading={health.loading} error={health.error} onRetry={health.retry} />

      <Section title="Configuration">
        <Surface>
          <View>
            <KeyValue label="Kind" value={nodeKindLabel(service.kind)} />
          <KeyValue label="Size" value={service.size} mono />
          <KeyValue label="Replicas" value={String(service.replicas)} mono />
          {service.port === undefined ? null : <KeyValue label="Port" value={String(service.port)} mono />}
          {service.healthPath ? <KeyValue label="Health path" value={service.healthPath} mono /> : null}
          {service.schedule ? <KeyValue label="Schedule" value={service.schedule} mono /> : null}
          <KeyValue label={service.source.type === "git" ? "Source, repo@ref" : service.source.type === "image" ? "Source, image" : "Source"} value={sourceLabel(service.source)} mono />
          </View>
        </Surface>
      </Section>

      <ServiceScale projectId={projectId} service={service} role={role} difference={difference} onReviewPlan={onReviewPlan} />

      <ServiceEnvironment env={service.env} />

      <Section title="Look closer">
        <RowGroup>
          <Row title="Logs" subtitle={environment ? `${service.name} on ${environment.name}` : undefined} leading={<Icon icon={ScrollText} tone="mute" />} onPress={onOpenLogs} disabled={!onOpenLogs} disabledReason={noEnvironment} />
          <Row title="Metrics" subtitle={environment ? `Requests, latency and errors on ${environment.name}` : undefined} leading={<Icon icon={Activity} tone="mute" />} onPress={onOpenMetrics} disabled={!onOpenMetrics} disabledReason={noEnvironment} />
        </RowGroup>
      </Section>
    </>
  );
}
