import { Stack, useRouter, type Href } from "expo-router";
import { useState } from "react";
import { Keyboard, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, ErrorNote, Input, RowGroup, Section, SkeletonRows, Text } from "@/components/ui";
import { useBootstrap } from "@/lib/queries";
import { routes } from "@/lib/routes";
import { useTheme } from "@/theme";

import { ResultRow } from "./result-row";
import { buildIndex, searchIndex, type SearchEntry, type SearchGroup } from "./search-index";

/** Rows a group shows before "Show all": enough to see the best matches of every group at once. */
const GROUP_PREVIEW = 5;

/**
 * Search — jump to a project, environment, service, resource or connection by
 * name. The focal element is the field; results follow each keystroke, grouped
 * by what they are, and are found in data already on the phone.
 */
export function SearchScreen() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const boot = useBootstrap();
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<SearchGroup[]>([]);

  const typed = query.trim();
  const index = boot.data ? buildIndex(boot.data) : [];
  const sections = searchIndex(index, typed);
  const projects = index.filter((entry) => entry.group === "projects");

  const close = () => (router.canGoBack() ? router.back() : router.replace(routes.overview()));
  /** Replacing the modal's route dismisses it and lands on the destination in one move. */
  const open = (href: Href) => {
    Keyboard.dismiss();
    router.replace(href);
  };

  const rows = (entries: SearchEntry[]) => entries.map((entry) => <ResultRow key={entry.key} entry={entry} onPress={() => open(entry.href)} />);

  const body = () => {
    if (boot.isPending) return <SkeletonRows count={5} />;
    if (!boot.data) return <ErrorNote error={boot.error} title="Could not load the workspace" onRetry={() => void boot.refetch()} />;

    if (!typed)
      return projects.length > 0 ? (
        <Section title="Jump to">
          <RowGroup>{rows(projects)}</RowGroup>
        </Section>
      ) : (
        <Text variant="secondary" tone="mute">
          No projects to jump to yet. Create one from the Projects tab.
        </Text>
      );

    if (sections.length === 0)
      return (
        <View style={{ gap: t.space.xs }}>
          <Text variant="secondary" tone="mute" selectable>{`No matches for “${typed}”`}</Text>
          <Text variant="meta" tone="faint">
            Search covers projects, environments, services, resources and connections in this workspace.
          </Text>
        </View>
      );

    return sections.map((section) => {
      const all = expanded.includes(section.id) || section.entries.length <= GROUP_PREVIEW + 1;
      return (
        <Section
          key={section.id}
          title={section.title}
          action={all ? undefined : { label: `Show all ${section.entries.length}`, onPress: () => setExpanded((current) => [...current, section.id]) }}>
          <RowGroup>{rows(all ? section.entries : section.entries.slice(0, GROUP_PREVIEW))}</RowGroup>
        </Section>
      );
    });
  };

  // An iOS modal is a card below the status bar and its scroll view insets itself; elsewhere the screen runs edge to edge.
  const ios = process.env.EXPO_OS === "ios";
  const topInset = ios ? 0 : insets.top;
  const bottomInset = ios ? 0 : insets.bottom;

  return (
    <View style={{ flex: 1, backgroundColor: t.c.ground }}>
      <Stack.Screen options={{ title: "Search" }} />
      <View
        style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, paddingLeft: t.space.gutter, paddingRight: t.space.sm, paddingTop: topInset + t.space.md, paddingBottom: t.space.md, borderBottomWidth: 1, borderBottomColor: t.c.rule }}>
        <View style={{ flex: 1 }}>
          <Input
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => {
              // Return opens the best match, as the list orders it.
              const best = sections[0]?.entries[0];
              if (best) open(best.href);
            }}
            placeholder="Search projects, services, environments"
            accessibilityLabel="Search this workspace"
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            clearButtonMode="while-editing"
            returnKeyType="go"
          />
        </View>
        <Button title="Cancel" variant="ghost" size="sm" onPress={close} />
      </View>

      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.xxxl + bottomInset, gap: t.space.xl }}>
        {body()}
      </ScrollView>
    </View>
  );
}
