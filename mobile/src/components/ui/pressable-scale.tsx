import type { ReactNode } from "react";
import type { AccessibilityRole, AccessibilityState, Insets, StyleProp, ViewStyle } from "react-native";

import { a11yState } from "./a11y";
import { AnimatedPressable, fireHaptic, usePressScale, type PressHaptic } from "./press";

export interface PressableScaleProps {
  children: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  /** layout and visuals of the pressable itself (it is a single node) */
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** default "button" */
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: AccessibilityState;
  /** shorthand for `accessibilityState.selected` */
  selected?: boolean;
  hitSlop?: number | Insets;
  /** haptic fired when the press commits (default none — the caller usually owns it) */
  haptic?: PressHaptic;
  testID?: string;
}

/** Button-like pressable for custom content: scales to 0.97 on press. Rows should highlight instead. */
export function PressableScale({ children, onPress, onLongPress, disabled, style, accessibilityLabel, accessibilityHint, accessibilityRole = "button", accessibilityState, selected, hitSlop, haptic = "none", testID }: PressableScaleProps) {
  const press = usePressScale();
  const state: AccessibilityState = { ...accessibilityState, disabled: accessibilityState?.disabled ?? !!disabled };
  if (selected !== undefined) state.selected = selected;
  return (
    <AnimatedPressable
      testID={testID}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      {...a11yState(state)}
      disabled={disabled}
      hitSlop={hitSlop}
      pressRetentionOffset={16}
      onPress={
        onPress
          ? () => {
              fireHaptic(haptic);
              onPress();
            }
          : undefined
      }
      onLongPress={onLongPress}
      onPressIn={press.onPressIn}
      onPressOut={press.onPressOut}
      style={[style, press.scaleStyle, { opacity: disabled ? 0.45 : press.pressed && press.reduced ? 0.8 : 1 }]}>
      {children}
    </AnimatedPressable>
  );
}
