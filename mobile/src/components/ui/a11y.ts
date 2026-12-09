import type { AccessibilityState, AccessibilityValue } from "react-native";

type AriaState = {
  accessibilityState: AccessibilityState;
  "aria-checked"?: boolean | "mixed";
  "aria-selected"?: boolean;
  "aria-busy"?: boolean;
  "aria-disabled"?: boolean;
  "aria-expanded"?: boolean;
};

/**
 * Accessibility state for both worlds: native reads `accessibilityState`,
 * react-native-web only reads the `aria-*` props. Spread the result on the element.
 */
export function a11yState(state: AccessibilityState): AriaState {
  const out: AriaState = { accessibilityState: state };
  if (state.checked !== undefined) out["aria-checked"] = state.checked;
  if (state.selected !== undefined) out["aria-selected"] = state.selected;
  if (state.busy !== undefined) out["aria-busy"] = state.busy;
  if (state.disabled !== undefined) out["aria-disabled"] = state.disabled;
  if (state.expanded !== undefined) out["aria-expanded"] = state.expanded;
  return out;
}

/** The same for a numeric value (steppers, progress). */
export function a11yValue(value: { min: number; max: number; now: number }): { accessibilityValue: AccessibilityValue; "aria-valuemin": number; "aria-valuemax": number; "aria-valuenow": number } {
  return { accessibilityValue: value, "aria-valuemin": value.min, "aria-valuemax": value.max, "aria-valuenow": value.now };
}
