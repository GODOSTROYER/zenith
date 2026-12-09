import { useRouter } from "expo-router";
import { ChevronRight, Compass } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { TimeAgo } from "@/components/domain";
import { GIMBAL_PRESENTATION, GimbalStatus, gimbalStateForRun } from "@/components/gimbal";
import { Button, Divider, EmptyState, Icon, Surface, Text } from "@/components/ui";
import { plural } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { NavigatorRun } from "@/lib/types";
import { useTheme } from "@/theme";

const FIRST_PAGE = 8;

export interface RunHistoryProps {
  /** earlier runs, newest first, without the one shown as active */
  runs: NavigatorRun[];
  /** a run is on screen above, so an empty list is not an empty Navigator */
  hasActiveRun: boolean;
}

/** What the Navigator has done for this project. Every row opens the recorded run. */
export function RunHistory({ runs, hasActiveRun }: RunHistoryProps) {
  const t = useTheme();
  const router = useRouter();
  const [showAll, setShowAll] = useState(false);

  if (runs.length === 0) {
    return hasActiveRun ? (
      <Text variant="secondary" tone="mute">
        No earlier runs for this project.
      </Text>
    ) : (
      <EmptyState
        compact
        icon={Compass}
        title="A plan before every change"
        body="Describe an outcome and the Navigator turns it into a sequence of registered actions, with scope, risk and approval visible before anything runs. It can do nothing you could not do yourself, and every step is recorded in the audit trail."
      />
    );
  }

  const visible = showAll ? runs : runs.slice(0, FIRST_PAGE);
  const hidden = runs.length - visible.length;

  return (
    <View style={{ gap: t.space.sm }}>
      <Surface padded={false}>
        {visible.map((run, index) => {
          const state = gimbalStateForRun(run);
          return (
            <View key={run.id}>
              {index > 0 ? <Divider inset={t.space.lg} /> : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${run.goal}. ${GIMBAL_PRESENTATION[state].label}.`}
                accessibilityHint="Opens the recorded run"
                onPress={() => router.push(routes.navigatorRun(run.id))}
                style={({ pressed }) => ({
                  minHeight: 52,
                  paddingHorizontal: t.space.lg,
                  paddingVertical: t.space.md,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: t.space.md,
                  backgroundColor: pressed ? t.c.press : "transparent",
                })}>
                <View style={{ flex: 1, gap: t.space.sm }}>
                  <Text variant="bodyStrong" numberOfLines={2}>
                    {run.goal}
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.sm }}>
                    <GimbalStatus state={state} />
                    <Text variant="meta" tone="faint" tabular>
                      {plural(run.steps.length, "step")}
                    </Text>
                    <TimeAgo iso={run.endedAt ?? run.createdAt} />
                  </View>
                </View>
                <Icon icon={ChevronRight} tone="ghost" size={16} strokeWidth={2} />
              </Pressable>
            </View>
          );
        })}
      </Surface>
      {hidden > 0 ? <Button title={`Show ${plural(hidden, "earlier run")}`} variant="secondary" size="sm" onPress={() => setShowAll(true)} /> : null}
    </View>
  );
}
