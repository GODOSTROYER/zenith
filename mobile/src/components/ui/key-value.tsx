import type { ReactNode } from "react";
import { View } from "react-native";

import { useTheme } from "@/theme";

import { Text } from "./text";
import type { Tone } from "./tone";

export interface KeyValueProps {
  label: string;
  /** optional when `trailing` carries the value */
  value?: string;
  mono?: boolean;
  /** rendered after the value on the value side, right-aligned (a badge, a chip) */
  trailing?: ReactNode;
  /** tone of the value (default ink) */
  valueTone?: Tone;
}

/** Label/value line for facts (region, revision, id). Value is selectable. */
export function KeyValue({ label, value, mono, trailing, valueTone = "ink" }: KeyValueProps) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: trailing ? "center" : "baseline", gap: t.space.lg, paddingVertical: t.space.xs }}>
      <Text variant="secondary" tone="mute" style={{ flexShrink: 0, maxWidth: "45%" }}>
        {label}
      </Text>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: t.space.sm }}>
        {value !== undefined && value !== "" ? (
          <Text variant={mono ? "mono" : "secondary"} tone={valueTone} tabular selectable align="right" style={{ flexShrink: 1, minWidth: 0 }}>
            {value}
          </Text>
        ) : null}
        {trailing}
      </View>
    </View>
  );
}
