import type { ReactNode } from "react";
import { Switch, View } from "react-native";

import { haptic } from "@/lib/haptics";
import { useTheme } from "@/theme";

import { Row } from "./row";

export interface SwitchRowProps {
  title: string;
  subtitle?: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  /** quiet line shown while `disabled` */
  disabledReason?: string;
  leading?: ReactNode;
  testID?: string;
}

/** A setting with a switch. The whole row is the 52pt target and one accessible switch. */
export function SwitchRow({ title, subtitle, value, onValueChange, disabled, disabledReason, leading, testID }: SwitchRowProps) {
  const t = useTheme();
  // Web's switch defaults to its own teal thumb; give every platform the same near-white one.
  const thumb = t.dark ? t.c.ink : t.c.overlay;
  const webOnly = process.env.EXPO_OS === "web" ? ({ activeThumbColor: thumb } as object) : null;
  return (
    <Row
      testID={testID}
      title={title}
      subtitle={subtitle}
      leading={leading}
      disabled={disabled}
      disabledReason={disabledReason}
      chevron={false}
      highlight={false}
      accessibilityRole="switch"
      accessibilityLabel={title}
      accessibilityHint={subtitle}
      accessibilityState={{ checked: value }}
      onPress={() => {
        haptic.select();
        onValueChange(!value);
      }}
      trailing={
        // Display only: the row takes the touch, so the two can never double-toggle.
        <View style={{ pointerEvents: "none" }} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Switch
            value={value}
            disabled={disabled}
            trackColor={{ true: t.c.signal, false: t.c.controlRule }}
            ios_backgroundColor={t.c.well}
            thumbColor={process.env.EXPO_OS === "ios" ? undefined : thumb}
            {...webOnly}
          />
        </View>
      }
    />
  );
}
