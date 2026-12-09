import { Stack, useRouter } from "expo-router";
import { Unplug } from "lucide-react-native";
import { View } from "react-native";

import { EnvChip, ProviderBadge } from "@/components/domain";
import { Button, Callout, Divider, EmptyState, ErrorNote, KeyValue, Row, RowGroup, Screen, Section, Skeleton, SkeletonRows, StatusDot, Surface, Text, useToast } from "@/components/ui";
import type { ZenithError } from "@/lib/client/contract";
import { timeAgo } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useBootstrap, useVerifyConnection } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { sortEnvironments } from "@/lib/selection";
import type { ProviderAvailability } from "@/lib/types";
import { usePullRefresh } from "@/screens/account/use-pull-refresh";
import { canVerify, connectionStatus, findProvider, providerLimit, providerName } from "@/screens/connections/connection-status";
import { useTheme } from "@/theme";

import { PermissionList } from "./permission-list";

const NOT_AVAILABLE: Record<Exclude<ProviderAvailability, "available">, string> = { preview: "is in Preview", planned: "is planned, not built", coming_later: "is coming later" };

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** One cloud connection: what it is, what the last preflight saw, and who depends on it. */
export function ConnectionScreen({ connectionId }: { connectionId: string }) {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const boot = useBootstrap();
  const verify = useVerifyConnection();
  const refresh = usePullRefresh(boot.refetch);
  const data = boot.data;
  const connection = data?.connections.find((c) => c.id === connectionId);

  if (!data) {
    return (
      <Screen refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}>
        <Stack.Screen options={{ title: "Connection" }} />
        {boot.isPending ? (
          <>
            <View style={{ gap: t.space.sm }}>
              <Skeleton width="40%" height={22} />
              <Skeleton width="60%" height={12} />
            </View>
            <SkeletonRows count={4} />
          </>
        ) : (
          <ErrorNote error={boot.error} onRetry={() => void boot.refetch()} title="Could not load this connection" />
        )}
      </Screen>
    );
  }

  if (!connection) {
    return (
      <Screen refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}>
        <Stack.Screen options={{ title: "Connection" }} />
        <EmptyState
          icon={Unplug}
          title="Connection not found"
          body="It may have been removed, or it belongs to another workspace."
          action={{ label: "All connections", onPress: () => router.dismissTo(routes.connections()) }}
        />
      </Screen>
    );
  }

  const provider = findProvider(data.providers, connection.provider);
  const status = connectionStatus(connection);
  const limit = provider ? providerLimit(provider) : undefined;
  const revoked = !!connection.revokedAt;
  const allowed = canVerify(data.role);
  const blocked = revoked ? "This connection was revoked. Add a new one on the web." : allowed ? undefined : "An editor or admin can run this check.";

  const environments = sortEnvironments(data.environments.filter((e) => e.connectionId === connection.id));
  const projectName = (projectId: string) => data.projects.find((p) => p.id === projectId)?.name ?? "Unknown project";

  const runVerify = () => {
    verify.mutate(connection.id, {
      onSuccess: () => {
        haptic.success();
        toast.show({ title: "Verification finished", body: "Status and permissions now show the latest preflight.", tone: "neutral" });
      },
      onError: (error) => {
        haptic.error();
        toast.show({ title: "Verification did not finish", body: [error.message, (error as ZenithError).fix].filter(Boolean).join(" "), tone: "err" });
      },
    });
  };

  return (
    <Screen refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}>
      <Stack.Screen options={{ title: connection.label }} />

      <View style={{ gap: t.space.lg }}>
        <View style={{ gap: t.space.xs }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
            <StatusDot tone={status.tone} pulse={status.pulse} />
            <Text variant="section">{status.label}</Text>
          </View>
          <Text variant="secondary" tone="mute">
            {revoked ? `Revoked ${timeAgo(connection.revokedAt)}` : connection.lastCheckedAt ? `Last checked ${timeAgo(connection.lastCheckedAt)}` : "Not checked yet"}
          </Text>
        </View>
        <Button title="Verify connection" variant="secondary" full loading={verify.isPending} disabled={!!blocked} disabledReason={blocked} onPress={runVerify} />
        {verify.isError && !verify.isPending ? <ErrorNote error={verify.error} title="Verification did not finish" onRetry={blocked ? undefined : runVerify} /> : null}
      </View>

      {provider && provider.availability !== "available" && limit ? <Callout tone="info" title={`${provider.displayName} ${NOT_AVAILABLE[provider.availability]}`} body={limit} /> : null}

      <Section title="Details" footnote={limit ? undefined : provider?.tagline}>
        <Surface>
          <KeyValue label="Provider" value={providerName(data.providers, connection.provider)} />
          {provider ? (
            <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.lg, paddingVertical: t.space.xs }}>
              <Text variant="secondary" tone="mute">
                Availability
              </Text>
              <ProviderBadge provider={provider.id} availability={provider.availability} />
            </View>
          ) : null}
          <KeyValue label="Region" value={connection.region} mono />
          <KeyValue label="Status" value={status.label} />
          <KeyValue label="Created" value={day(connection.createdAt)} />
          <KeyValue label="Last checked" value={connection.lastCheckedAt ? timeAgo(connection.lastCheckedAt) : "Never"} />
          <Divider />
          <KeyValue label="Connection ID" value={connection.id} mono />
        </Surface>
      </Section>

      <Section title="Permissions">
        <Text variant="secondary" tone="mute">
          The last preflight snapshot, not a live check of your cloud.
        </Text>
        <PermissionList declared={connection.declaredPermissions} granted={connection.grantedPermissions} />
      </Section>

      <Section title="Environments using this connection">
        {environments.length > 0 ? (
          <RowGroup>
            {environments.map((environment) => (
              <Row
                key={environment.id}
                title={projectName(environment.projectId)}
                subtitle={environment.region}
                trailing={<EnvChip name={environment.name} envClass={environment.class} />}
                onPress={() => router.push(routes.project(environment.projectId))}
              />
            ))}
          </RowGroup>
        ) : (
          <Text variant="secondary" tone="mute">
            No environment uses this connection.
          </Text>
        )}
      </Section>
    </Screen>
  );
}
