import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { ActorDot, EnvChip, TimeAgo } from "@/components/domain";
import { Icon, Text } from "@/components/ui";
import { rev } from "@/lib/format";
import type { Environment, Revision } from "@/lib/types";
import { useTheme } from "@/theme";

import { TimelineEntry, type RailKind } from "./timeline-entry";

export interface RevisionEntryProps {
  revision: Revision;
  /** environments running this revision, in listing order */
  deployedTo: Environment[];
  above: RailKind;
  below: RailKind;
  onPress: () => void;
}

/** A revision on the timeline: `r14` in mono, its message, who snapshotted it and where it runs. */
export function RevisionEntry({ revision, deployedTo, above, below, onPress }: RevisionEntryProps) {
  const t = useTheme();
  const inProduction = deployedTo.some((e) => e.class === "production");
  const message = revision.message.trim();
  const where = deployedTo.length > 0 ? `Deployed to ${deployedTo.map((e) => e.name).join(", ")}.` : "Not deployed anywhere.";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Revision ${revision.number}. ${message || "No message"}. By ${revision.author.name}. ${where}`}
      accessibilityHint="Opens the revision"
      onPress={onPress}
      style={({ pressed }) => ({ paddingHorizontal: t.space.gutter, backgroundColor: pressed ? t.c.press : "transparent" })}>
      <TimelineEntry node={inProduction ? "prod" : deployedTo.length > 0 ? "live" : "hollow"} above={above} below={below}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
          {/* The revision tag, a step larger than the chip: it is what this row is. */}
          <Text variant="mono" tabular style={{ fontFamily: t.font.monoMedium, fontSize: t.type.heading.fontSize, lineHeight: t.type.heading.lineHeight }}>
            {rev(revision.number)}
          </Text>
          <View style={{ flex: 1 }} />
          <TimeAgo iso={revision.createdAt} />
          <Icon icon={ChevronRight} tone="ghost" size={16} strokeWidth={2} />
        </View>

        <Text variant="body" tone={message ? "ink" : "mute"} numberOfLines={3}>
          {message || "No message"}
        </Text>

        <ActorDot actor={revision.author} />

        {deployedTo.length > 0 ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: t.space.sm }}>
            {deployedTo.map((e) => (
              <EnvChip key={e.id} name={e.name} envClass={e.class} />
            ))}
          </View>
        ) : null}
      </TimelineEntry>
    </Pressable>
  );
}
