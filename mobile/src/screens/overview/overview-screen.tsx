import { Stack, useRouter } from "expo-router";
import { Boxes, Search } from "lucide-react-native";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DemoBanner } from "@/components/domain";
import { EmptyState, ErrorNote, IconButton, Screen } from "@/components/ui";
import { useApprovals, useAudit, useBootstrap } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { useSession } from "@/lib/session";
import { useTheme } from "@/theme";

import { ACTIVITY_ROWS } from "./glance";
import { OverviewContent } from "./overview-content";
import { OverviewSkeleton } from "./overview-skeleton";

/**
 * Overview — the home tab. Opened by someone on call, glancing at a phone: in
 * two seconds they must know whether everything is fine and whether anything
 * needs them. The focal element is the status sentence on the sky band;
 * everything below it is a quieter ledger.
 */
export function OverviewScreen() {
  const t = useTheme();
  const router = useRouter();
  const { session } = useSession();
  const boot = useBootstrap();
  const approvals = useApprovals();
  const audit = useAudit({ limit: ACTIVITY_ROWS });
  const insets = useSafeAreaInsets();

  const demo = session.mode === "demo";
  const data = boot.data;

  // All three poll on a timer. `Screen` shows the spinner only for a pull the user made, and holds it until this settles.
  const refresh = () => Promise.all([boot.refetch(), approvals.refetch(), audit.refetch()]);
  const refetching = boot.isRefetching || approvals.isRefetching || audit.isRefetching;
  // An unpadded `Screen` leaves the insets to its content: Android is edge to edge, iOS insets the scroll view itself.
  const bottomInset = process.env.EXPO_OS === "android" ? insets.bottom : 0;

  const body = () => {
    if (!data) {
      if (boot.isPending) return <OverviewSkeleton />;
      return (
        <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg }}>
          <ErrorNote title="Could not load the workspace" error={boot.error} onRetry={refresh} />
        </View>
      );
    }
    if (data.projects.length === 0) {
      const mayCreate = data.role !== "viewer";
      return (
        <View>
          {demo ? <DemoBanner /> : null}
          <EmptyState
            icon={Boxes}
            title="Nothing running yet"
            body={
              mayCreate
                ? "Start from a blueprint or begin blank. You review the plan and its estimated cost before anything deploys."
                : "This workspace has no projects. Ask an admin or editor to create the first one."
            }
            action={mayCreate ? { label: "Create a project", onPress: () => router.push(routes.newProject()) } : undefined}
          />
        </View>
      );
    }
    // Approvals decide what the status sentence says; wait for their first answer rather than change it a moment later.
    if (approvals.isPending) return <OverviewSkeleton />;
    return (
      <OverviewContent
        boot={data}
        staleError={boot.error}
        readAt={boot.dataUpdatedAt}
        onRetry={refresh}
        approvals={approvals.data ?? []}
        approvalsError={approvals.error}
        onRetryApprovals={() => void approvals.refetch()}
        activity={audit.data}
        activityError={audit.error}
        onRetryActivity={() => void audit.refetch()}
        demo={demo}
      />
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: data?.workspace.name ?? "Overview",
          headerRight: () => <IconButton icon={Search} label="Search" onPress={() => router.push(routes.search())} />,
        }}
      />
      <Screen padded={false} refreshing={refetching} onRefresh={refresh} contentStyle={{ paddingBottom: t.space.xxxl + bottomInset, gap: t.space.xxl }}>
        {body()}
      </Screen>
    </>
  );
}
