import { Stack, useRouter } from "expo-router";
import { History } from "lucide-react-native";
import { useState } from "react";
import { FlatList, RefreshControl, View } from "react-native";

import { EmptyState, ErrorNote, Skeleton, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import { useProject, useRevisions } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { sortEnvironments } from "@/lib/selection";
import type { Revision } from "@/lib/types";
import { useTheme } from "@/theme";

import { deployedEnvironments } from "./deployed-environments";
import { RevisionEntry } from "./revision-entry";
import { WorkingCopyEntry } from "./working-copy-entry";

/**
 * Revisions — the immutable history of the manifest, as a timeline. The
 * working copy sits on top; where it is ahead of an environment the rail down
 * to the newest revision turns vermilion: that stretch is not deployed yet.
 */
export function RevisionsScreen({ projectId }: { projectId: string }) {
  const t = useTheme();
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);

  const revisions = useRevisions(projectId);
  const project = useProject(projectId);

  const list = [...(revisions.data ?? [])].sort((a, b) => b.number - a.number);
  const environments = sortEnvironments(project.data?.environments ?? []);
  const pendingChanges = project.data?.pendingChanges ?? {};
  const proposed = environments.some((e) => (pendingChanges[e.id] ?? 0) > 0);
  // Hold the first paint until both have settled, so chips and the working copy do not pop in.
  const loading = revisions.isPending || project.isPending;

  const refresh = () => {
    setRefreshing(true);
    void Promise.all([revisions.refetch(), project.refetch()]).finally(() => setRefreshing(false));
  };

  const header = loading ? undefined : (
    <View>
      {revisions.error && revisions.data ? (
        <View style={{ paddingHorizontal: t.space.gutter, paddingBottom: t.space.md }}>
          <ErrorNote error={revisions.error} title="Could not refresh revisions" onRetry={() => void revisions.refetch()} />
        </View>
      ) : null}
      {project.data ? (
        <WorkingCopyEntry
          environments={environments}
          pendingChanges={pendingChanges}
          below={list.length === 0 ? "none" : proposed ? "proposed" : "rule"}
          onReviewPlan={(environmentId) => router.push(routes.deploy(projectId, environmentId))}
        />
      ) : (
        <View style={{ paddingHorizontal: t.space.gutter, paddingBottom: t.space.md }}>
          <ErrorNote error={project.error} title="Could not load the working copy" onRetry={() => void project.refetch()} />
        </View>
      )}
    </View>
  );

  const body = () => {
    if (loading)
      return (
        <View style={{ gap: t.space.xxl }}>
          {[0, 1, 2, 3].map((row) => (
            <View key={row} style={{ gap: t.space.sm }}>
              <Skeleton width="18%" height={22} />
              <Skeleton width="82%" />
              <Skeleton width="40%" height={12} />
            </View>
          ))}
        </View>
      );
    if (!revisions.data) return <ErrorNote error={revisions.error} title="Could not load revisions" onRetry={() => void revisions.refetch()} />;
    return <EmptyState icon={History} title="No revisions yet" body="A revision is snapshotted every time you deploy. Deploy once and the history starts here." />;
  };

  const renderItem = ({ item, index }: { item: Revision; index: number }) => (
    <RevisionEntry
      revision={item}
      deployedTo={deployedEnvironments(item, environments)}
      above={index === 0 ? (!project.data ? "none" : proposed ? "proposed" : "rule") : "rule"}
      below={index === list.length - 1 ? "none" : "rule"}
      onPress={() => router.push(routes.revision(item.id))}
    />
  );

  return (
    <>
      <Stack.Screen options={{ title: "Revisions" }} />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: t.c.ground }}
        contentContainerStyle={{ paddingTop: t.space.lg, paddingBottom: t.space.xxxl }}
        data={loading ? [] : list}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.sm }}>{body()}</View>}
        ListFooterComponent={
          !loading && list.length > 0 ? (
            <Text variant="meta" tone="faint" style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg }}>
              {`${plural(list.length, "revision")}. Each is an immutable snapshot of the manifest.`}
            </Text>
          ) : undefined
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.c.inkMute} />}
      />
    </>
  );
}
