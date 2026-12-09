import type { LucideIcon } from "lucide-react-native";
import type { StyleProp, ViewStyle } from "react-native";

import { useTheme } from "@/theme";

import { a11yState } from "./a11y";
import { AnimatedPressable, fireHaptic, usePressScale, type PressHaptic } from "./press";
import { toneColor, type Tone } from "./tone";

export interface IconButtonProps {
  icon: LucideIcon;
  /** required: icon-only controls need an accessible name */
  label: string;
  onPress?: () => void;
  tone?: Tone;
  /** filled round tile instead of a bare icon */
  filled?: boolean;
  disabled?: boolean;
  size?: number;
  /** haptic fired with the press (default none) */
  haptic?: PressHaptic;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function IconButton({ icon: Icon, label, onPress, tone = "ink", filled, disabled, size = 20, haptic = "none", style, testID }: IconButtonProps) {
  const t = useTheme();
  const press = usePressScale();
  const box = filled ? 40 : 32;
  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      {...a11yState({ disabled: !!disabled })}
      disabled={disabled}
      // the visible tile is 32–40pt; the slop completes the 44pt target
      hitSlop={(t.hit - box) / 2 + t.space.hair}
      pressRetentionOffset={16}
      onPress={() => {
        fireHaptic(haptic);
        onPress?.();
      }}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={[
        {
          width: box,
          height: box,
          borderRadius: t.radius.pill,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: filled ? (press.pressed ? t.c.well : t.c.surface) : press.pressed ? t.c.press : "transparent",
          borderWidth: filled ? 1 : 0,
          borderColor: filled ? t.c.rule : "transparent",
        },
        press.scaleStyle,
        style,
      ]}>
      <Icon size={size} color={disabled ? t.c.inkGhost : toneColor(t.c, tone)} strokeWidth={1.8} />
    </AnimatedPressable>
  );
}
