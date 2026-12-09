import Constants from "expo-constants";
import { Stack, useRouter } from "expo-router";

import { SimulatedChip } from "@/components/domain";
import { ErrorNote, Row, RowGroup, Screen, Section, SkeletonRows, StatusDot, useToast } from "@/components/ui";
import { plural } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useBootstrap } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { useClient, useSession } from "@/lib/session";
import { worstConnectionTone } from "@/screens/connections/connection-status";
import { useThemePreference, type ThemePreference } from "@/theme";

import { confirm } from "./confirm";
import { IdentityBlock, IdentityBlockSkeleton } from "./identity-block";
import { usePullRefresh } from "./use-pull-refresh";

const APPEARANCE: Record<ThemePreference, string> = { system: "System", light: "Light", dark: "Dark", amoled: "AMOLED" };

/** The You tab: who you are, where the data comes from, and the way out. */
export function AccountScreen() {
  const router = useRouter();
  const toast = useToast();
  const { session, startDemo, signOut } = useSession();
  const client = useClient();
  const boot = useBootstrap();
  const { preference } = useThemePreference();
  const refresh = usePullRefresh(boot.refetch);

  const demo = session.mode === "demo";
  const data = boot.data;
  const version = Constants.expoConfig?.version;

  const serverDetail = !data ? "Zenith server" : !data.auth.configured ? "Zenith server, running without accounts" : data.user ? `Signed in as ${data.user.email}` : "Zenith server, not signed in";

  const openDemo = () =>
    confirm({
      title: "Switch to the demo workspace?",
      message: `This disconnects from ${client.origin}. You can connect to it again from this screen.`,
      confirmLabel: "Open demo",
      onConfirm: () => {
        haptic.commit();
        startDemo();
        toast.show({ title: "Showing the demo workspace", body: "Sample data, simulated engine." });
      },
    });

  const leave = () =>
    confirm({
      title: demo ? "Leave the demo?" : `Disconnect from ${client.origin}?`,
      message: demo ? "You will return to the welcome screen." : "You will return to the welcome screen. Nothing on the server changes.",
      confirmLabel: demo ? "Leave demo" : "Disconnect",
      destructive: true,
      onConfirm: () => {
        haptic.commit();
        signOut();
        router.replace(routes.welcome());
      },
    });

  const liveConnections = data?.connections.filter((c) => !c.revokedAt) ?? [];
  const connectionTone = data ? worstConnectionTone(data.connections) : undefined;

  return (
    <Screen refreshing={refresh.refreshing} onRefresh={refresh.onRefresh}>
      <Stack.Screen options={{ title: "You" }} />

      {data ? (
        <IdentityBlock user={data.user} demo={demo} role={data.role} workspaceName={data.workspace.name} />
      ) : boot.isPending ? (
        <IdentityBlockSkeleton />
      ) : (
        <ErrorNote error={boot.error} onRetry={() => void boot.refetch()} title="Could not load your workspace" />
      )}

      <Section title="Data source" footnote={demo ? "Everything in the demo is sample data. Deploys are simulated and nothing is provisioned." : undefined}>
        <RowGroup>
          {demo ? <Row title="Demo workspace" subtitle="Sample data, simulated engine" trailing={<SimulatedChip />} /> : <Row title={client.origin} subtitle={serverDetail} />}
          <Row title={demo ? "Connect a server" : "Switch server"} subtitle={demo ? "Use your own Zenith server instead" : undefined} onPress={() => router.push(routes.connect())} />
          {demo ? null : <Row title="Explore the demo workspace" subtitle="Sample data. Disconnects from this server." onPress={openDemo} />}
        </RowGroup>
      </Section>

      {data ? (
        <Section title="Workspace">
          <RowGroup>
            <Row
              title={data.workspace.name}
              subtitle="Members and roles"
              value={data.members.length > 0 ? plural(data.members.length, "member") : undefined}
              onPress={() => router.push(routes.workspace())}
            />
            <Row
              title="Cloud connections"
              value={String(liveConnections.length)}
              trailing={connectionTone ? <StatusDot tone={connectionTone} /> : undefined}
              onPress={() => router.push(routes.connections())}
            />
          </RowGroup>
        </Section>
      ) : boot.isPending ? (
        <Section title="Workspace">
          <SkeletonRows count={2} />
        </Section>
      ) : null}

      <Section title="Preferences">
        <RowGroup>
          <Row title="Appearance" value={APPEARANCE[preference]} onPress={() => router.push(routes.appearance())} />
        </RowGroup>
      </Section>

      <Section title="About">
        <RowGroup>
          <Row title="About Zenith" value={version ? `v${version}` : undefined} mono onPress={() => router.push(routes.about())} />
        </RowGroup>
      </Section>

      <RowGroup>
        <Row title={demo ? "Leave demo" : "Disconnect"} destructive chevron={false} onPress={leave} />
      </RowGroup>
    </Screen>
  );
}
