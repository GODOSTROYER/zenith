import { Stack, useRouter } from "expo-router";
import { Cloud } from "lucide-react-native";

import { EmptyState, ErrorNote, RowGroup, Screen, Section, SkeletonRows } from "@/components/ui";
import { useBootstrap } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { usePullRefresh } from "@/screens/account/use-pull-refresh";

import { ConnectionRow } from "./connection-row";
import { findProvider, providerName } from "./connection-status";
import { ProviderList } from "./provider-list";

/** The clouds this workspace is connected to, and every provider with its honest label. */
export function ConnectionsScreen() {
  const router = useRouter();
  const boot = useBootstrap();
  const refresh = usePullRefresh(boot.refetch);
  const data = boot.data;

  if (!data) {
    return (
      <Screen refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}>
        <Stack.Screen options={{ title: "Connections" }} />
        {boot.isPending ? (
          <>
            <Section title="Your connections">
              <SkeletonRows count={2} />
            </Section>
            <Section title="Providers">
              <SkeletonRows count={4} />
            </Section>
          </>
        ) : (
          <ErrorNote error={boot.error} onRetry={() => void boot.refetch()} title="Could not load connections" />
        )}
      </Screen>
    );
  }

  const { connections, providers } = data;

  return (
    <Screen refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}>
      <Stack.Screen options={{ title: "Connections" }} />

      <Section title="Your connections" footnote="Add or rotate connections on the web.">
        {connections.length > 0 ? (
          <RowGroup>
            {connections.map((connection) => (
              <ConnectionRow
                key={connection.id}
                connection={connection}
                provider={findProvider(providers, connection.provider)}
                providerName={providerName(providers, connection.provider)}
                onPress={() => router.push(routes.connection(connection.id))}
              />
            ))}
          </RowGroup>
        ) : (
          <EmptyState icon={Cloud} title="No connections yet" body="A connection tells Zenith where an environment runs. Once one is added on the web it appears here." />
        )}
      </Section>

      {providers.length > 0 ? (
        <Section title="Providers" footnote="Only Available providers can be deployed to from Zenith.">
          <ProviderList providers={providers} />
        </Section>
      ) : null}
    </Screen>
  );
}
