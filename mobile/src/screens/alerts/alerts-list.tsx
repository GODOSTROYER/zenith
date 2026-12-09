import { Bell } from "lucide-react-native";
import type { ReactNode } from "react";
import { RefreshControl, SectionList, View } from "react-native";

import { Divider, EmptyState, ErrorNote, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import { useBootstrap } from "@/lib/queries";
import type { AlertEvent } from "@/lib/types";
import { usePullRefresh } from "@/screens/activity/use-pull-refresh";
import { useTheme } from "@/theme";

import { groupAlerts, RESOLVED_LIMIT, watchedEnvironments } from "./alert-model";
import { AlertRow } from "./alert-row";
import type { ProjectAlerts } from "./alerts-collector";
import { AlertsSkeleton } from "./alerts-skeleton";
import { useAlertsRefresh } from "./use-alerts-refresh";

/** The web polls a project's alerts every 20s; so does this screen while it is in front. */
const POLL_MS = 20_000;
const VIEWER_REASON = "Viewers can't acknowledge alerts. Ask a workspace admin for editor access.";

interface AlertSection {
  key: string;
  title: string;
  total: number;
  footnote?: string;
  data: AlertEvent[];
}

/**
 * Every project's alerts as one list: what is firing and nobody has yet, what
 * someone has acknowledged, what recently resolved. It is the route's scroll
 * container.
 */
export function AlertsList({ results }: { results: ProjectAlerts[] }) {
  const t = useTheme();
  const boot = useBootstrap();
  const refreshAlerts = useAlertsRefresh(
    results.map((result) => result.projectId),
    { pollMs: POLL_MS },
  );
  const pull = usePullRefresh(() => Promise.all([boot.refetch(), refreshAlerts()]));

  const projects = new Map((boot.data?.projects ?? []).map((project) => [project.id, project]));
  const environments = new Map((boot.data?.environments ?? []).map((environment) => [environment.id, environment]));

  const loading = boot.isPending || results.some((result) => result.isPending);
  const failed = results.filter((result) => !result.loaded && result.error);
  const allFailed = results.length > 0 && failed.length === results.length;
  const groups = groupAlerts(results.flatMap((result) => result.events));
  const total = groups.firing.length + groups.acknowledged.length + groups.resolved.length;
  const watched = watchedEnvironments(results.flatMap((result) => result.rules));
  const watching = watched > 0 ? `Rules are watching ${plural(watched, "environment")}.` : "No alert rules are enabled yet, so nothing is being watched.";
  const blockedReason = boot.data?.role === "viewer" ? VIEWER_REASON : undefined;

  const ready = !loading && !allFailed && !(boot.error && !boot.data);
  const sections: AlertSection[] = !ready
    ? []
    : [
        { key: "firing", title: "Firing", total: groups.firing.length, data: groups.firing },
        { key: "acknowledged", title: "Acknowledged", total: groups.acknowledged.length, data: groups.acknowledged },
        {
          key: "resolved",
          title: "Resolved",
          total: groups.resolved.length,
          data: groups.resolved.slice(0, RESOLVED_LIMIT),
          footnote: groups.resolved.length > RESOLVED_LIMIT ? `The latest ${RESOLVED_LIMIT} resolved alerts. Older history is on the web.` : undefined,
        },
      ].filter((section) => section.data.length > 0);

  const status =
    groups.firing.length > 0
      ? `${plural(groups.firing.length, "alert")} firing`
      : groups.acknowledged.length > 0
        ? "Nothing new is firing"
        : "Nothing firing";

  const body = () => {
    // Never the empty state while the first load is still resolving.
    if (boot.error && !boot.data) {
      return (
        <Padded>
          <ErrorNote error={boot.error} title="Couldn't load your projects" onRetry={() => void boot.refetch()} />
        </Padded>
      );
    }
    if (loading) return <AlertsSkeleton />;
    if (allFailed) {
      return (
        <Padded>
          <ErrorNote error={failed[0]?.error} title="Couldn't load alerts" onRetry={() => void refreshAlerts()} />
        </Padded>
      );
    }
    // Some projects did not answer: the note above says so, and "No alerts" would overclaim.
    if (failed.length > 0) return undefined;
    return <EmptyState icon={Bell} title="No alerts" body={watching} />;
  };

  return (
    <SectionList
      sections={sections}
      keyExtractor={(event) => event.id}
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      stickySectionHeadersEnabled={false}
      style={{ flex: 1, backgroundColor: t.c.ground }}
      contentContainerStyle={{ flexGrow: 1, paddingBottom: t.space.xxxl }}
      refreshControl={<RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} tintColor={t.c.inkMute} />}
      ListHeaderComponent={
        ready && (total > 0 || failed.length > 0) ? (
          <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, gap: t.space.lg }}>
            {total > 0 ? (
              <View style={{ gap: t.space.xs }}>
                <Text variant="section">{status}</Text>
                <Text variant="secondary" tone="mute">
                  {groups.firing.length === 0 && groups.acknowledged.length > 0 ? `${plural(groups.acknowledged.length, "acknowledged alert")} still open. ${watching}` : watching}
                </Text>
              </View>
            ) : null}
            {failed.length > 0 ? (
              <ErrorNote
                error={failed[0]?.error}
                title={`Couldn't load alerts for ${failed.map((result) => projects.get(result.projectId)?.name ?? "a project").join(", ")}`}
                onRetry={() => void refreshAlerts()}
              />
            ) : null}
          </View>
        ) : undefined
      }
      renderSectionHeader={({ section }) => (
        <View
          accessibilityRole="header"
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            marginHorizontal: t.space.gutter,
            paddingTop: t.space.xl,
            paddingBottom: t.space.sm,
            borderBottomWidth: 1,
            borderBottomColor: t.c.rule,
          }}>
          <Text variant="label" tone="faint">
            {section.title}
          </Text>
          <Text variant="monoSmall" tone="faint" tabular>
            {section.total}
          </Text>
        </View>
      )}
      renderSectionFooter={({ section }) =>
        section.footnote ? (
          <Text variant="meta" tone="faint" style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.sm }}>
            {section.footnote}
          </Text>
        ) : null
      }
      ItemSeparatorComponent={Separator}
      renderItem={({ item }) => {
        const environment = environments.get(item.environmentId);
        return (
          <AlertRow
            event={item}
            projectName={projects.get(item.projectId)?.name ?? "Project"}
            environment={environment ? { name: environment.name, class: environment.class } : undefined}
            blockedReason={blockedReason}
          />
        );
      }}
      ListEmptyComponent={body()}
    />
  );
}

function Separator() {
  const t = useTheme();
  return <Divider inset={t.space.gutter} />;
}

function Padded({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xl }}>{children}</View>;
}
