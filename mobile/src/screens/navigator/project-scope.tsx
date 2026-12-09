import { View } from "react-native";

import { FilterChips, Text } from "@/components/ui";
import type { Project } from "@/lib/types";
import { useTheme } from "@/theme";

export interface ProjectScopeProps {
  projects: Project[];
  value: string;
  onChange: (projectId: string) => void;
}

/** Which project the Navigator is planning for. A run never spans projects. */
export function ProjectScope({ projects, value, onChange }: ProjectScopeProps) {
  const t = useTheme();
  const current = projects.find((project) => project.id === value);

  if (projects.length < 2) {
    return (
      <View style={{ flexDirection: "row", alignItems: "baseline", gap: t.space.sm }}>
        <Text variant="label" tone="faint">
          Project
        </Text>
        <Text variant="secondary" numberOfLines={1} style={{ flexShrink: 1, fontFamily: t.font.uiSemi }}>
          {current?.name ?? "—"}
        </Text>
      </View>
    );
  }

  return (
    // Bleeds to the screen edges so a long project list scrolls under the gutter.
    <View accessibilityLabel="Project the Navigator plans for" style={{ marginHorizontal: -t.space.gutter, paddingLeft: t.space.gutter }}>
      <FilterChips options={projects.map((project) => ({ value: project.id, label: project.name }))} value={value} onChange={onChange} />
    </View>
  );
}
