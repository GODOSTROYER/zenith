import { useMemo, type ReactNode } from "react";
import { View } from "react-native";

import { useTheme } from "@/theme";

import { FieldContext } from "./row-context";
import { Text } from "./text";

export interface FieldProps {
  label: string;
  hint?: string;
  /** replaces the hint and marks the `Input` inside as invalid */
  error?: string;
  children: ReactNode;
}

/** A labelled control with its hint or its error. The `Input` inside inherits the label and the invalid state. */
export function Field({ label, hint, error, children }: FieldProps) {
  const t = useTheme();
  const context = useMemo(() => ({ label, invalid: !!error }), [label, error]);
  return (
    <View style={{ gap: t.space.sm }}>
      <Text variant="label" tone="faint">
        {label}
      </Text>
      <FieldContext value={context}>{children}</FieldContext>
      {error ? (
        <Text variant="meta" tone="err" selectable accessibilityRole="alert" accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : hint ? (
        <Text variant="meta" tone="faint">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}
