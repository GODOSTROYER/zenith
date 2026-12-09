import { Stack, useRouter } from "expo-router";
import { Rocket } from "lucide-react-native";
import { useState } from "react";
import { FlatList, RefreshControl, View } from "react-native";

import { EnvChip, RevisionTag } from "@/components/domain";
import { EmptyState, ErrorNote, FilterChips, SegmentedControl, Skeleton, SkeletonRows, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import { useDeployments, useProject } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { pickEnvironment, sortEnvironments } from "@/lib/selection";
import { useTheme } from "@/theme";

import { DayHeader } from "./day-header";
import { DeployRow } from "./deploy-row";
import { STATUS_FILTERS, currentDeploymentId, groupByDay, matchesFilter, newestFirst, type DeployListItem, type StatusFilter } from "./group-deployments";

/**
 * Deploys — every apply an environment has seen, newest first, by day.
 * The focal element is the ledger itself; the header only says which
 * environment it is and what that environment runs now.
 */
export function DeploysScreen({ projectId, environmentId }: { projectId: string; environmentId?: string }) {
  const t = useTheme();
  const router = useRouter();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [refreshing, setRefreshing] = useState(false);

  const project = useProject(projectId);
  const environments = sortEnvironments(project.data?.environments ?? []);
  const env = pickEnvironment(environments, environmentId);
  const deployments = useDeployments(env?.id);

  const revisionNumbers = new Map((project.data?.revisions ?? []).map((r) => [r.id, r.number]));
  const all = newestFirst(deployments.data ?? []);
  const currentId = currentDeploymentId(env, all);
  const shown = all.filter((d) => matchesFilter(d, status));
  const { items, sticky } = groupByDay(shown);

  const refresh = () => {
    setRefreshing(true);
    void Promise.all([project.refetch(), env ? deployments.refetch() : undefined]).finally(() => setRefreshing(false));
  };

  const header = (
    <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.sm, gap: t.space.lg }}>
      {environments.length > 1 && env ? (
        <FilterChips options={environments.map((e) => ({ value: e.id, label: e.name }))} value={env.id} onChange={(next) => router.setParams({ environmentId: next })} />
      ) : null}

      {env ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
          <EnvChip name={env.name} envClass={env.class} />
          <Text variant="monoSmall" tone="faint" numberOfLines={1} style={{ flexShrink: 1 }}>
            {env.region}
          </Text>
          <View style={{ flex: 1 }} />
          {env.deployedRevisionId ? (
            <>
              <Text variant="secondary" tone="mute">
                Running
              </Text>
              <RevisionTag number={revisionNumbers.get(env.deployedRevisionId)} />
            </>
          ) : (
            <Text variant="secondary" tone="mute">
              Nothing deployed
            </Text>
          )}
        </View>
      ) : null}

      {all.length > 0 ? <SegmentedControl options={STATUS_FILTERS} value={status} onChange={setStatus} /> : null}

      {/* A failed refresh keeps the rows already on screen and says so above them. */}
      {deployments.error && deployments.data ? <ErrorNote error={deployments.error} title="Could not refresh deployments" onRetry={() => void deployments.refetch()} /> : null}
      {project.error && project.data ? <ErrorNote error={project.error} title="Could not refresh the project" onRetry={() => void project.refetch()} /> : null}
    </View>
  );

  /** What the list shows when it has no rows: loading, error, or one of the empty states. */
  const body = () => {
    if (project.isPending)
      return (
        <View style={{ gap: t.space.lg }}>
          <Skeleton width="60%" height={34} radius={t.radius.pill} />
          <SkeletonRows count={5} />
        </View>
      );
    if (!project.data) return <ErrorNote error={project.error} title="Could not load this project" onRetry={() => void project.refetch()} />;
    if (!env) return <EmptyState icon={Rocket} title="No environments yet" body="Deployments are recorded per environment, and this project has none." />;
    if (deployments.isPending) return <SkeletonRows count={5} />;
    if (!deployments.data) return <ErrorNote error={deployments.error} title="Could not load deployments" onRetry={() => void deployments.refetch()} />;
    if (all.length === 0)
      return (
        <EmptyState
          icon={Rocket}
          title={`No deployments to ${env.name} yet.`}
          body="Review the plan to see what would change and what it would cost before anything applies."
          action={{ label: "Review plan", onPress: () => router.push(routes.deploy(projectId, env.id)) }}
        />
      );
    if (status === "all") return null;
    return <EmptyState title={`No ${status} deployments in ${env.name}.`} body={`${plural(all.length, "deployment")} recorded in total.`} action={{ label: "Show all", onPress: () => setStatus("all") }} />;
  };

  const renderItem = ({ item }: { item: DeployListItem }) =>
    item.type === "day" ? (
      <DayHeader label={item.label} count={item.count} />
    ) : (
      <DeployRow
        deployment={item.deployment}
        revisionNumber={revisionNumbers.get(item.deployment.revisionId)}
        current={item.deployment.id === currentId}
        firstOfDay={item.firstOfDay}
        onPress={() => router.push(routes.deployment(item.deployment.id))}
      />
    );

  return (
    <>
      <Stack.Screen options={{ title: "Deploys" }} />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        style={{ flex: 1, backgroundColor: t.c.ground }}
        contentContainerStyle={{ paddingBottom: t.space.xxxl }}
        data={items}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        // Sticky indices count the list header as cell 0.
        stickyHeaderIndices={sticky.map((index) => index + 1)}
        ListHeaderComponent={header}
        ListEmptyComponent={<View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.sm }}>{body()}</View>}
        ListFooterComponent={
          items.length > 0 ? (
            <Text variant="meta" tone="faint" style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xl }}>
              {`${status === "all" ? plural(all.length, "deployment") : `${shown.length} of ${plural(all.length, "deployment")}`} to ${env?.name ?? "this environment"}. Cost changes are estimates.`}
            </Text>
          ) : null
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.c.inkMute} />}
      />
    </>
  );
}
