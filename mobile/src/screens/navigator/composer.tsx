import { ArrowUp } from "lucide-react-native";
import { ScrollView, View } from "react-native";

import { Button, Input, PressableScale, Text } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { useTheme } from "@/theme";

/** Real goals the planner understands; tapping one fills the composer. */
export const SUGGESTED_GOALS = ["Scale the worker to 2 replicas", "Add a cache in front of the API", "Roll back production", "What changed this week?"] as const;

export interface ComposerProps {
  value: string;
  onChange: (next: string) => void;
  onSubmit: () => void;
  /** a plan request is in flight */
  busy: boolean;
  /** why a goal cannot be planned right now (role, autonomy); disables the composer */
  blockedReason?: string;
}

/** The Navigator's one input. Sending asks for a plan; nothing here executes. */
export function Composer({ value, onChange, onSubmit, busy, blockedReason }: ComposerProps) {
  const t = useTheme();
  const empty = value.trim().length === 0;
  const blocked = Boolean(blockedReason);

  return (
    <View style={{ gap: t.space.md }}>
      <Input
        value={value}
        onChangeText={onChange}
        multiline
        editable={!blocked && !busy}
        placeholder="Ask the Navigator to plan a change…"
        accessibilityLabel="Goal for the Navigator"
        autoCapitalize="sentences"
        maxLength={600}
        style={{ minHeight: t.space.huge + t.space.xxxl, paddingTop: t.space.md, paddingBottom: t.space.md, textAlignVertical: "top", opacity: blocked ? 0.6 : 1 }}
      />

      {empty && !blocked ? (
        // Bleeds to the screen edges so the last chip reads as "more this way".
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={{ marginHorizontal: -t.space.gutter, flexGrow: 0 }}
          contentContainerStyle={{ paddingHorizontal: t.space.gutter, gap: t.space.sm }}>
          {SUGGESTED_GOALS.map((goal) => (
            <PressableScale
              key={goal}
              accessibilityLabel={`Use the goal: ${goal}`}
              onPress={() => {
                haptic.tap();
                onChange(goal);
              }}
              style={{
                minHeight: t.hit,
                justifyContent: "center",
                paddingHorizontal: t.space.md,
                borderRadius: t.radius.control,
                borderCurve: "continuous",
                backgroundColor: t.c.navDim,
              }}>
              <Text variant="secondary">{goal}</Text>
            </PressableScale>
          ))}
        </ScrollView>
      ) : null}

      <View style={{ gap: t.space.xs }}>
        <Button
          title="Plan"
          variant="nav"
          icon={ArrowUp}
          full
          loading={busy}
          disabled={blocked || empty}
          disabledReason={blockedReason ?? "Describe the change first. The Navigator plans from a goal."}
          onPress={onSubmit}
          testID="navigator-plan"
        />
        {!blocked && !empty ? (
          <Text variant="meta" tone="faint" align="center">
            {busy ? "Preparing a typed plan. Nothing is being deployed." : "This asks for a plan. Nothing runs until you approve it."}
          </Text>
        ) : null}
      </View>
    </View>
  );
}
