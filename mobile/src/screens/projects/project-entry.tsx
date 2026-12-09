import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { deployLabel } from "@/components/domain";
import { Icon, Text } from "@/components/ui";
import type { Deployment, Environment, Project } from "@/lib/types";
import { useTheme } from "@/theme";

import { manifestCounts } from "./describe-project";
import { EnvironmentLine } from "./environment-line";

export interface ProjectEntryProps {
  project: Project;
  /** where it came from, already in words */
  origin: string;
  /** sandbox → staging → production, each with its latest deployment if it has one */
  environments: { environment: Environment; deployment: Deployment | undefined }[];
  onPress: () => void;
}

/**
 * A project on the ground: its name, what it is made of, then one ruled line
 * per environment. The whole entry opens the project and highlights as a row.
 */
export function ProjectEntry({ project, origin, environments, onPress }: ProjectEntryProps) {
  const t = useTheme();
  const counts = manifestCounts(project.workingManifest);
  const spoken = environments.map(({ environment, deployment }) => `${environment.name}: ${deployment ? deployLabel(deployment.status) : "not deployed"}`).join(", ");

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${project.name}. ${origin}, ${counts}. ${spoken || "No environments yet"}`}
      accessibilityHint="Opens the project"
      onPress={onPress}
      style={({ pressed }) => ({ paddingHorizontal: t.space.gutter, paddingVertical: t.space.lg, gap: t.space.md, backgroundColor: pressed ? t.c.press : "transparent" })}>
      <View style={{ gap: t.space.hair }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
          <Text variant="heading" numberOfLines={1} style={{ flex: 1 }}>
            {project.name}
          </Text>
          <Icon icon={ChevronRight} tone="ghost" size={16} strokeWidth={2} />
        </View>
        <Text variant="secondary" tone="mute" tabular numberOfLines={2}>
          {`${origin} · ${counts}`}
        </Text>
      </View>

      <View>
        {environments.length > 0 ? (
          environments.map(({ environment, deployment }) => <EnvironmentLine key={environment.id} environment={environment} deployment={deployment} />)
        ) : (
          <View style={{ minHeight: t.hit, justifyContent: "center", borderTopWidth: 1, borderTopColor: t.c.rule }}>
            <Text variant="meta" tone="faint">
              No environments yet
            </Text>
          </View>
        )}
      </View>
    </Pressable>
  );
}
