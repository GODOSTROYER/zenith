import { Stack, useRouter } from "expo-router";
import { FolderPlus, Plus } from "lucide-react-native";
import { useState } from "react";
import { FlatList, RefreshControl, View } from "react-native";

import { Button, EmptyState, ErrorNote, IconButton, Input, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import { useBlueprints, useBootstrap } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { environmentsOf, latestDeployment } from "@/lib/selection";
import type { Project } from "@/lib/types";
import { useTheme } from "@/theme";

import { originLabel } from "./describe-project";
import { ProjectEntry } from "./project-entry";
import { ProjectEntrySkeleton } from "./project-entry-skeleton";

/**
 * Projects — every project of the workspace with the state of each of its
 * environments. The focal element is the ledger of entries: a name, then what
 * each environment is running. Tapping an entry opens the project.
 */
export function ProjectsScreen() {
  const t = useTheme();
  const router = useRouter();
  const boot = useBootstrap();
  // Only used to write a blueprint's name instead of its id; the list works without it.
  const blueprints = useBlueprints();
  const [query, setQuery] = useState("");
  // Bootstrap polls on a timer, so `isRefetching` would flash the spinner; this is true only for a pull the user made.
  const [refreshing, setRefreshing] = useState(false);

  const projects = boot.data?.projects ?? [];
  const needle = query.trim().toLowerCase();
  const shown = needle ? projects.filter((project) => project.name.toLowerCase().includes(needle) || project.slug.toLowerCase().includes(needle)) : projects;

  const openNew = () => router.push(routes.newProject());
  const refresh = () => {
    setRefreshing(true);
    void boot.refetch().finally(() => setRefreshing(false));
  };

  const header = (
    <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.sm, gap: t.space.md }}>
      {projects.length > 0 ? (
        <Input
          value={query}
          onChangeText={setQuery}
          placeholder="Filter by name"
          accessibilityLabel="Filter projects by name"
          autoCapitalize="none"
          autoCorrect={false}
          clearButtonMode="while-editing"
          returnKeyType="search"
        />
      ) : null}
      {needle && shown.length > 0 ? (
        <Text variant="meta" tone="faint" tabular>
          {`${shown.length} of ${plural(projects.length, "project")}`}
        </Text>
      ) : null}
      {/* A failed refresh keeps the entries already on screen and says so above them. */}
      {boot.error && boot.data ? <ErrorNote error={boot.error} title="Could not refresh projects" onRetry={() => void boot.refetch()} /> : null}
    </View>
  );

  /** What the list shows when it has no entries: loading, error, no projects, or no match. */
  const body = () => {
    if (boot.isPending)
      return (
        <View>
          {[0, 1, 2].map((index) => (
            <ProjectEntrySkeleton key={index} />
          ))}
        </View>
      );
    if (!boot.data)
      return (
        <View style={{ paddingHorizontal: t.space.gutter }}>
          <ErrorNote error={boot.error} title="Could not load projects" onRetry={() => void boot.refetch()} />
        </View>
      );
    if (projects.length === 0)
      return (
        <EmptyState
          icon={FolderPlus}
          title="No projects yet"
          body="A project is an editable manifest and its environments. Start from a blueprint or begin blank. Nothing is deployed until you review a plan."
          action={{ label: "Create a project", onPress: openNew }}
        />
      );
    return (
      <View style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.sm, gap: t.space.sm, alignItems: "flex-start" }}>
        <Text variant="secondary" tone="mute">{`No projects match “${query.trim()}”.`}</Text>
        <Button title="Clear filter" variant="secondary" size="sm" onPress={() => setQuery("")} />
      </View>
    );
  };

  const renderItem = ({ item }: { item: Project }) => (
    <ProjectEntry
      project={item}
      origin={originLabel(item, blueprints.data)}
      environments={environmentsOf(boot.data, item.id).map((environment) => ({ environment, deployment: latestDeployment(boot.data, environment.id) }))}
      onPress={() => router.push(routes.project(item.id))}
    />
  );

  return (
    <>
      <Stack.Screen options={{ title: "Projects", headerRight: () => <IconButton icon={Plus} label="New project" onPress={openNew} /> }} />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        style={{ flex: 1, backgroundColor: t.c.ground }}
        contentContainerStyle={{ paddingBottom: t.space.xxxl }}
        data={shown}
        keyExtractor={(project) => project.id}
        renderItem={renderItem}
        ItemSeparatorComponent={ProjectGap}
        ListHeaderComponent={header}
        ListEmptyComponent={body()}
        ListFooterComponent={
          boot.data && shown.length > 0 && !needle ? (
            <Text variant="meta" tone="faint" tabular style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xl }}>
              {`${plural(projects.length, "project")} in ${boot.data.workspace.name}.`}
            </Text>
          ) : undefined
        }
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.c.inkMute} />}
      />
    </>
  );
}

/** Air between projects: entries are separated by space, their environments by hairlines. */
function ProjectGap() {
  const t = useTheme();
  return <View style={{ height: t.space.sm }} />;
}
