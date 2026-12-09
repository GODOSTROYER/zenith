import { Stack, useRouter } from "expo-router";
import { Inbox } from "lucide-react-native";
import { useState } from "react";
import { FlatList, RefreshControl, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EmptyState, ErrorNote, Skeleton, Surface, Text } from "@/components/ui";
import { useApprovals, useBootstrap } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { Approval } from "@/lib/types";
import { useTheme } from "@/theme";

import { productionSentence, readerNote, waitingSentence } from "./approval-labels";
import { ApprovalRow } from "./approval-row";

/**
 * Approvals — everything waiting on a human decision, across the workspace.
 * Focal element: the first row. The list is the page; a row opens the decision sheet.
 */
export function ApprovalsScreen() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const approvals = useApprovals();
  const boot = useBootstrap();
  const [pulling, setPulling] = useState(false);

  // Both queries poll; the spinner belongs to the pull alone.
  const refresh = () => {
    setPulling(true);
    void Promise.all([approvals.refetch(), boot.refetch()]).finally(() => setPulling(false));
  };

  // Newest first: the request that just woke someone up is the one on top.
  const waiting = (approvals.data ?? []).slice().sort((a, b) => b.requestedAt.localeCompare(a.requestedAt));
  const production = boot.data ? productionSentence(waiting, boot.data.environments) : undefined;
  const note = readerNote(boot.data?.role);

  const renderItem = ({ item }: { item: Approval }) => (
    <ApprovalRow
      approval={item}
      projectName={boot.data ? (boot.data.projects.find((project) => project.id === item.projectId)?.name ?? "Unknown project") : boot.error ? "Unknown project" : undefined}
      environment={boot.data?.environments.find((environment) => environment.id === item.environmentId)}
      onPress={() => router.push(routes.approval(item.id))}
    />
  );

  return (
    <>
      <Stack.Screen options={{ title: "Approvals" }} />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: t.c.ground }}
        // iOS insets the list for the header and home indicator itself; Android is edge to edge.
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.xxxl + (process.env.EXPO_OS === "android" ? insets.bottom : 0) }}
        data={waiting}
        keyExtractor={(approval) => approval.id}
        renderItem={renderItem}
        ItemSeparatorComponent={Gap}
        refreshControl={<RefreshControl refreshing={pulling} onRefresh={refresh} tintColor={t.c.inkMute} />}
        ListHeaderComponent={
          waiting.length > 0 ? (
            <View style={{ gap: t.space.xs, paddingBottom: t.space.lg }}>
              <Text variant="heading">
                {waitingSentence(waiting.length)}
                {production ? (
                  <Text variant="heading" tone="prod">
                    {` ${production}`}
                  </Text>
                ) : null}
              </Text>
              {note ? (
                <Text variant="meta" tone="faint">
                  {note}
                </Text>
              ) : null}
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          approvals.isPending ? (
            <Loading />
          ) : approvals.error && !approvals.data ? (
            <ErrorNote error={approvals.error} onRetry={() => void approvals.refetch()} title="Approvals did not load" />
          ) : (
            <EmptyState icon={Inbox} title="Nothing is waiting on you." body="A deployment or a Navigator step that needs a decision appears here, and you can decide it from anywhere." />
          )
        }
      />
    </>
  );
}

function Gap() {
  const t = useTheme();
  return <View style={{ height: t.space.md }} />;
}

/** Row-shaped placeholders: the first load never shows the empty state. */
function Loading() {
  const t = useTheme();
  return (
    <View style={{ gap: t.space.md }}>
      {[0, 1, 2].map((index) => (
        <Surface key={index}>
          <Skeleton width="30%" height={12} />
          <Skeleton width="80%" height={20} />
          <Skeleton width="60%" height={12} />
          <Skeleton width="45%" height={22} />
        </Surface>
      ))}
    </View>
  );
}
