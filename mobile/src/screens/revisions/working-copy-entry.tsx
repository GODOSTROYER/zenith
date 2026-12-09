import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { EnvChip } from "@/components/domain";
import { Icon, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import type { Environment } from "@/lib/types";
import { useTheme } from "@/theme";

import { TimelineEntry, type RailKind } from "./timeline-entry";

export interface WorkingCopyEntryProps {
  /** project environments in listing order */
  environments: Environment[];
  /** undeployed changes in the working manifest, per environment id */
  pendingChanges: Record<string, number>;
  /** rail toward the newest revision; "none" when there is no history yet */
  below: RailKind;
  onReviewPlan: (environmentId: string) => void;
}

/**
 * The working manifest, above the newest revision. It is not a revision — it
 * is what the next one would capture — so when it is ahead of an environment
 * it carries the proposed rail and a way to read the plan.
 */
export function WorkingCopyEntry({ environments, pendingChanges, below, onReviewPlan }: WorkingCopyEntryProps) {
  const t = useTheme();
  const ahead = environments.filter((e) => (pendingChanges[e.id] ?? 0) > 0);
  const proposed = ahead.length > 0;

  return (
    <View style={{ paddingHorizontal: t.space.gutter }}>
      <TimelineEntry node={proposed ? "proposed" : "hollow"} above="none" below={below}>
        <Text variant="heading">Working copy</Text>
        <Text variant="secondary" tone="mute">
          {proposed
            ? "The manifest as it is edited now. It holds changes that are not deployed."
            : environments.length > 0
              ? "The manifest as it is edited now. Every environment is up to date with it."
              : "The manifest as it is edited now. This project has no environment to deploy it to."}
        </Text>

        {proposed ? (
          <View>
            {ahead.map((e, index) => (
              <Pressable
                key={e.id}
                accessibilityRole="button"
                accessibilityLabel={`Review plan for ${e.name}, ${plural(pendingChanges[e.id] ?? 0, "undeployed change")}`}
                onPress={() => onReviewPlan(e.id)}
                style={({ pressed }) => ({
                  minHeight: t.hit,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: t.space.sm,
                  borderTopWidth: index > 0 ? 1 : 0,
                  borderTopColor: t.c.rule,
                  backgroundColor: pressed ? t.c.press : "transparent",
                })}>
                <EnvChip name={e.name} envClass={e.class} />
                <Text variant="secondary" tone="mute" tabular numberOfLines={1} style={{ flex: 1 }}>
                  {plural(pendingChanges[e.id] ?? 0, "change")}
                </Text>
                <Text variant="secondary" tone="signal" style={{ fontFamily: t.font.uiSemi }}>
                  Review plan
                </Text>
                <Icon icon={ChevronRight} tone="signal" size={16} strokeWidth={2} />
              </Pressable>
            ))}
          </View>
        ) : null}
      </TimelineEntry>
    </View>
  );
}
