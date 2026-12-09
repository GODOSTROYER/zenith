import { useRouter } from "expo-router";
import { ScrollText } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { FlatList, RefreshControl, View } from "react-native";

import { EmptyState, ErrorNote, FilterChips, Text } from "@/components/ui";
import { useAudit, useBootstrap } from "@/lib/queries";
import { useTheme } from "@/theme";

import { EventRow } from "./event-row";
import { buildFeed, didFail, eventTarget, FILTER_LABEL, matchesFilter, type ActivityFilter, type FeedItem } from "./feed-model";
import { FeedSkeleton } from "./feed-skeleton";
import { usePullRefresh } from "./use-pull-refresh";

/** How far back the phone reads. The web keeps the whole trail. */
const LIMIT = 100;
const FILTERS: ActivityFilter[] = ["all", "people", "navigator", "system", "failed"];

export interface ActivityFeedProps {
  /** scope the trail to one project; omit for the whole workspace */
  projectId?: string;
  /** rendered above the filters and scrolls with the list (the tab's inbox strip) */
  header?: ReactNode;
  /** anything else pull-to-refresh should reload alongside the trail */
  onRefresh?: () => Promise<unknown>;
}

/**
 * The audit trail as a timeline: what happened, who did it, did it work.
 * It is the route's scroll container — render it first, with nothing around it.
 */
export function ActivityFeed({ projectId, header, onRefresh }: ActivityFeedProps) {
  const t = useTheme();
  const router = useRouter();
  const audit = useAudit({ projectId, limit: LIMIT });
  const boot = useBootstrap();
  const [filter, setFilter] = useState<ActivityFilter>("all");
  const pull = usePullRefresh(() => Promise.all([audit.refetch(), onRefresh?.()]));

  const events = audit.data ?? [];
  const failedCount = events.filter(didFail).length;
  const items = buildFeed(events.filter((event) => matchesFilter(event, filter)));

  const projects = new Map((boot.data?.projects ?? []).map((project) => [project.id, project]));
  const environments = new Map((boot.data?.environments ?? []).map((environment) => [environment.id, environment]));

  const renderItem = ({ item }: { item: FeedItem }) => {
    if (item.kind === "day") {
      return (
        <View accessibilityRole="header" style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xl, paddingBottom: t.space.xs }}>
          <Text variant="label" tone="faint">
            {item.label}
          </Text>
        </View>
      );
    }
    const { event } = item;
    const project = event.projectId ? projects.get(event.projectId) : undefined;
    const environment = event.environmentId ? environments.get(event.environmentId) : undefined;
    const target = eventTarget(event, { projectKnown: !!project, environmentKnown: !!environment, scopedProjectId: projectId });
    // Workspace feed: say which project. A project that is gone is named as gone, never guessed.
    const projectName = projectId || !event.projectId ? undefined : (project?.name ?? (boot.data ? "Project no longer available" : undefined));
    return (
      <EventRow
        event={event}
        projectName={projectName}
        environment={environment ? { name: environment.name, class: environment.class } : undefined}
        first={item.first}
        last={item.last}
        onPress={target ? () => router.push(target) : undefined}
      />
    );
  };

  const body = () => {
    // Never the empty state while the first load is still resolving.
    if (audit.isPending) return <FeedSkeleton />;
    if (audit.error && !audit.data) {
      return (
        <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xl }}>
          <ErrorNote error={audit.error} title="Couldn't load activity" onRetry={() => void audit.refetch()} />
        </View>
      );
    }
    if (events.length === 0) {
      return (
        <EmptyState
          icon={ScrollText}
          title="No activity yet."
          body={projectId ? "Deploys, edits and Navigator runs in this project will appear here." : "Deploys, edits and Navigator runs across your projects will appear here."}
        />
      );
    }
    return (
      <EmptyState
        title={filter === "failed" ? "Nothing failed" : `No ${FILTER_LABEL[filter]} activity`}
        body={`Nothing in the latest ${events.length} actions matches this filter.`}
        action={{ label: "Show all", onPress: () => setFilter("all") }}
      />
    );
  };

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.key}
      renderItem={renderItem}
      contentInsetAdjustmentBehavior="automatic"
      style={{ flex: 1, backgroundColor: t.c.ground }}
      contentContainerStyle={{ flexGrow: 1, paddingBottom: t.space.xxxl }}
      initialNumToRender={12}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.c.inkMute} />}
      ListHeaderComponent={
        <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, gap: t.space.xl }}>
          {header}
          {events.length > 0 ? (
            <FilterChips
              options={FILTERS.map((value) => ({ value, label: FILTER_LABEL[value], count: value === "failed" && failedCount > 0 ? failedCount : undefined }))}
              value={filter}
              onChange={setFilter}
            />
          ) : null}
          {/* a background refresh failed: keep the trail, say that it may be behind */}
          {audit.error && audit.data ? <ErrorNote error={audit.error} title="Couldn't refresh activity" onRetry={() => void audit.refetch()} /> : null}
        </View>
      }
      ListEmptyComponent={body()}
      ListFooterComponent={
        events.length >= LIMIT ? (
          <Text variant="meta" tone="faint" align="center" style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xl }}>
            {`Showing the latest ${LIMIT} actions. The full trail is on the web.`}
          </Text>
        ) : undefined
      }
    />
  );
}
