import { Pressable } from "react-native";

import { Text } from "@/components/ui";
import { useTheme } from "@/theme";

/** "Cancel" for a modal's header: leaves without doing anything. Ink, so the plan's one vermilion thing stays the action. */
export function HeaderCancel({ onPress }: { onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Cancel"
      accessibilityHint="Closes the plan without deploying."
      onPress={onPress}
      hitSlop={t.space.md}
      style={({ pressed }) => ({ minHeight: t.hit, minWidth: t.hit, justifyContent: "center", opacity: pressed ? 0.6 : 1 })}>
      <Text variant="body">Cancel</Text>
    </Pressable>
  );
}
