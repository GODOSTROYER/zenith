import { Minus, Plus } from "lucide-react-native";
import { View, type AccessibilityActionEvent } from "react-native";

import { haptic } from "@/lib/haptics";
import { useTheme } from "@/theme";

import { a11yState, a11yValue } from "./a11y";
import { IconButton } from "./icon-button";
import { Text } from "./text";

export interface StepperProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  onChange: (next: number) => void;
  /** what is being counted ("Replicas") — names the control for screen readers */
  label?: string;
  disabled?: boolean;
}

/** − value + for small integers (replicas). Fires `haptic.select()` itself on each step. */
export function Stepper({ value, min = 0, max = 10, step = 1, onChange, label, disabled }: StepperProps) {
  const t = useTheme();
  const name = label ?? "value";
  const canDown = !disabled && value > min;
  const canUp = !disabled && value < max;

  const move = (direction: 1 | -1) => {
    const next = Math.min(max, Math.max(min, value + direction * step));
    if (next === value) return;
    haptic.select();
    onChange(next);
  };

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === "increment") move(1);
    if (event.nativeEvent.actionName === "decrement") move(-1);
  };

  return (
    <View
      // One adjustable element for VoiceOver / TalkBack; on web the two buttons stay individually reachable.
      accessible={process.env.EXPO_OS !== "web"}
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      {...a11yValue({ min, max, now: value })}
      {...a11yState({ disabled: !!disabled })}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={onAccessibilityAction}
      style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
      <IconButton icon={Minus} label={`Decrease ${name}`} filled size={18} disabled={!canDown} onPress={() => move(-1)} />
      {/* Fixed-width, tabular: the buttons never move as the figure changes. */}
      <Text variant="heading" tabular align="center" style={{ minWidth: t.space.xxl }} tone={disabled ? "ghost" : "ink"}>
        {value}
      </Text>
      <IconButton icon={Plus} label={`Increase ${name}`} filled size={18} disabled={!canUp} onPress={() => move(1)} />
    </View>
  );
}
