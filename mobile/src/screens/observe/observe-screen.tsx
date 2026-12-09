import { Stack, useRouter } from "expo-router";
import { Rocket } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { EmptyState, ErrorNote, FilterChips, RowGroup, Screen, Section, Skeleton, SkeletonRows, Text } from "@/components/ui";
import { useAlerts, useHealth, useProject } from "@/lib/queries";
import { haptic } from "@/lib/haptics";
import { routes } from "@/lib/routes";
import { pickEnvironment, sortEnvironments } from "@/lib/selection";
import type { MetricRange } from "@/lib/types";
import { useTheme } from "@/theme";

import { FiringAlerts } from "./firing-alerts";
import { HealthSummary } from "./health-summary";
import { MetricsSection } from "./metrics-section";
import { ServiceRow } from "./service-row";
import { useEnvironmentMetrics } from "./use-environment-metrics";

/**
 * Observe — the running system of one environment: a health sentence (the
 * focal element), anything firing, each service, then its signals over time.
 * Everything here reads what is deployed, and says so when it is simulated.
 */
export function ObserveScreen({ projectId, environmentId }: { projectId: string; environmentId?: string }) {
  const t = useTheme();
  const router = useRouter();
  const [pickedEnvironment, setPickedEnvironment] = useState(environmentId);
  const [range, setRange] = useState<MetricRange>("24h");
  const [pickedService, setPickedService] = useState<string>();
  const [refreshing, setRefreshing] = useState(false);

  const project = useProject(projectId);
  const environments = sortEnvironments(project.data?.environments ?? []);
  const environment = pickEnvironment(environments, pickedEnvironment);
  // Health and metrics describe what is running; with nothing deployed there is nothing to ask for.
  const liveId = environment?.deployedRevisionId ? environment.id : undefined;

  const health = useHealth(liveId);
  const alerts = useAlerts(projectId);
  const services = health.data?.services ?? [];
  const scope = services.some((service) => service.serviceId === pickedService) ? pickedService : undefined;
  const metrics = useEnvironmentMetrics(liveId, range, scope);

  const firing = (alerts.data?.events ?? []).filter((event) => event.environmentId === environment?.id && !event.resolvedAt);
  const manifestServices = project.data?.project.workingManifest.services ?? [];
  const revisionNumber = project.data?.revisions.find((revision) => revision.id === environment?.deployedRevisionId)?.number;
  const notDeployed = !liveId || health.data?.state === "not_deployed";

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([project.refetch(), alerts.refetch(), liveId ? health.refetch() : null, liveId ? metrics.refetch() : null]);
    setRefreshing(false);
  };

  const selectEnvironment = (next: string) => {
    setPickedEnvironment(next);
    setPickedService(undefined);
  };

  const toggleScope = (serviceId: string) => {
    haptic.select();
    setPickedService(scope === serviceId ? undefined : serviceId);
  };

  return (
    <>
      <Stack.Screen options={{ title: "Observe" }} />
      <Screen refreshing={refreshing} onRefresh={refresh}>
        {project.isPending ? (
          <>
            <Skeleton width="70%" height={34} radius={t.radius.pill} />
            <HealthSkeleton />
          </>
        ) : !project.data ? (
          <ErrorNote error={project.error} onRetry={() => void project.refetch()} title="This project could not be loaded" />
        ) : !environment ? (
          <EmptyState title="No environments yet" body="This project has no environment to observe. Create one from the project on the web." />
        ) : (
          <>
            <FilterChips options={environments.map((item) => ({ value: item.id, label: item.name }))} value={environment.id} onChange={selectEnvironment} />

            {notDeployed ? null : health.data ? (
              <View style={{ gap: t.space.md }}>
                <HealthSummary health={health.data} environment={environment} revisionNumber={revisionNumber} />
                {health.error ? (
                  <Text variant="meta" tone="warn" selectable>
                    {`Could not refresh health: ${health.error.message} Showing the last check.`}
                  </Text>
                ) : null}
              </View>
            ) : health.isPending ? (
              <HealthSkeleton />
            ) : (
              <ErrorNote error={health.error} onRetry={() => void health.refetch()} title={`Health for ${environment.name} could not be checked`} />
            )}

            <FiringAlerts events={firing} onOpen={() => router.push(routes.alerts())} />
            {alerts.error && !alerts.data ? (
              <Text variant="meta" tone="warn" selectable>
                {`Alerts could not be loaded: ${alerts.error.message} Pull down to try again.`}
              </Text>
            ) : null}

            {notDeployed ? (
              <EmptyState
                icon={Rocket}
                title={`Nothing is deployed to ${environment.name} yet`}
                body="Health, metrics and logs appear here after the first deploy."
                action={{ label: "Review plan", onPress: () => router.push(routes.deploy(projectId, environment.id)) }}
              />
            ) : (
              <>
                {health.data && services.length > 0 ? (
                  <Section title="Services" footnote="Tap a service to chart it alone.">
                    <RowGroup>
                      {services.map((service) => (
                        <ServiceRow
                          key={service.serviceId}
                          service={service}
                          kind={manifestServices.find((item) => item.id === service.serviceId)?.kind ?? "web"}
                          selected={scope === service.serviceId}
                          onSelect={() => toggleScope(service.serviceId)}
                          onOpenLogs={() => router.push(routes.logs(projectId, environment.id, service.serviceId))}
                        />
                      ))}
                    </RowGroup>
                  </Section>
                ) : null}

                <MetricsSection metrics={metrics} range={range} onRangeChange={setRange} services={services} scope={scope} onScopeChange={setPickedService} />
              </>
            )}
          </>
        )}
      </Screen>
    </>
  );
}

function HealthSkeleton() {
  const t = useTheme();
  return (
    <>
      <View style={{ gap: t.space.md }}>
        <Skeleton width="85%" height={32} />
        <Skeleton width="45%" height={12} />
      </View>
      <SkeletonRows count={3} />
    </>
  );
}
