import { Stack, useRouter } from "expo-router";
import { FileQuestion } from "lucide-react-native";
import { useState } from "react";
import { View } from "react-native";

import { ActorDot, EnvChip, TimeAgo } from "@/components/domain";
import { EmptyState, ErrorNote, Screen, Section, Skeleton, SkeletonRows, Text } from "@/components/ui";
import { clock, dayLabel, rev } from "@/lib/format";
import { useBootstrap, useProject, useRevision } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { sortEnvironments } from "@/lib/selection";
import { deployedEnvironments } from "@/screens/revisions/deployed-environments";
import { useTheme } from "@/theme";

import { ManifestLedger } from "./manifest-ledger";
import { RevisionActions } from "./revision-actions";
import { RevisionChanges } from "./revision-changes";

/** A client reports an unknown id as a 404 `ZenithError`; a bare "not found" message counts too. */
const isNotFound = (error: Error) => (error as { status?: number }).status === 404 || /not found/i.test(error.message);

/**
 * One revision: what it said, where it runs, what it changed, and the way to
 * put an environment back on it. The focal element is the message; the
 * manifest ledger is reference and comes last.
 */
export function RevisionScreen({ revisionId }: { revisionId: string }) {
  const t = useTheme();
  const router = useRouter();
  const [refreshing, setRefreshing] = useState(false);

  const detail = useRevision(revisionId);
  const revision = detail.data?.revision;
  const project = useProject(revision?.projectId);
  const role = useBootstrap().data?.role;

  const environments = sortEnvironments(project.data?.environments ?? []);

  const refresh = () => {
    setRefreshing(true);
    void Promise.all([detail.refetch(), revision ? project.refetch() : undefined]).finally(() => setRefreshing(false));
  };

  const notFound = (
    <EmptyState
      icon={FileQuestion}
      title="Revision not found"
      body="It may belong to another workspace, or the link is out of date. A project's Revisions screen lists every revision that exists."
      action={router.canGoBack() ? { label: "Go back", onPress: () => router.back() } : { label: "Go to projects", onPress: () => router.replace(routes.projects()) }}
    />
  );

  const body = () => {
    if (!revisionId) return notFound;
    if (detail.isPending)
      return (
        <>
          <View style={{ gap: t.space.md }}>
            <Skeleton width="85%" height={24} />
            <Skeleton width="45%" height={12} />
          </View>
          <SkeletonRows count={3} />
          <SkeletonRows count={4} />
        </>
      );

    if (!detail.data || !revision) {
      if (!detail.error || isNotFound(detail.error)) return notFound;
      return <ErrorNote error={detail.error} title="Could not load this revision" onRetry={() => void detail.refetch()} />;
    }

    const message = revision.message.trim();
    const running = deployedEnvironments(revision, environments);

    return (
      <>
        {detail.error ? <ErrorNote error={detail.error} title="Could not refresh this revision" onRetry={() => void detail.refetch()} /> : null}

        <View style={{ gap: t.space.md }}>
          <Text variant="section" tone={message ? "ink" : "mute"} selectable>
            {message || "No message"}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", columnGap: t.space.md, rowGap: t.space.xs }}>
            <ActorDot actor={revision.author} />
            <TimeAgo iso={revision.createdAt} tone="mute" />
            <Text variant="meta" tone="faint" tabular>{`${dayLabel(revision.createdAt)} · ${clock(revision.createdAt)}`}</Text>
          </View>
        </View>

        {project.isPending ? (
          <Section title="Deployed to">
            <Skeleton width="40%" height={22} />
          </Section>
        ) : !project.data ? (
          <ErrorNote error={project.error} title="Could not load this revision's environments" onRetry={() => void project.refetch()} />
        ) : (
          <Section title="Deployed to">
            {running.length > 0 ? (
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: t.space.sm }}>
                {running.map((e) => (
                  <EnvChip key={e.id} name={e.name} envClass={e.class} />
                ))}
              </View>
            ) : (
              <Text variant="secondary" tone="mute">
                Not deployed anywhere
              </Text>
            )}
          </Section>
        )}

        <RevisionChanges changeset={detail.data.changeset} previous={detail.data.previous} onOpenPrevious={(id) => router.push(routes.revision(id))} />

        {project.data ? (
          <RevisionActions
            revision={revision}
            environments={environments}
            revisions={project.data.revisions}
            role={role}
            onPlan={(environmentId) => router.push(routes.deploy(revision.projectId, environmentId, revision.id))}
          />
        ) : null}

        <Section title="Manifest at this revision">
          <ManifestLedger manifest={revision.manifest} />
        </Section>
      </>
    );
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: revision ? rev(revision.number) : "Revision",
          // Revisions are written in mono everywhere, the header included.
          ...(revision ? { headerTitleStyle: { fontFamily: t.font.monoMedium, fontSize: t.type.heading.fontSize, color: t.c.ink } } : null),
        }}
      />
      <Screen refreshing={refreshing} onRefresh={refresh}>
        {body()}
      </Screen>
    </>
  );
}
