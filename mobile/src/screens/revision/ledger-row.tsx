import type { ReactNode } from "react";
import { View } from "react-native";

import { Text } from "@/components/ui";
import { useTheme } from "@/theme";

export interface LedgerRowProps {
  label: string;
  /** quiet qualifier after the label: a kind, "estimate" */
  detail?: string;
  /** render the label in mono (hostnames) */
  mono?: boolean;
  /** no rule above the first row of a ledger */
  first?: boolean;
  /** the figure, right-aligned */
  children?: ReactNode;
}

/** A ruled ledger line: label left in Manrope, figure right in mono, hairline between rows. */
export function LedgerRow({ label, detail, mono, first, children }: LedgerRowProps) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md, paddingVertical: t.space.sm, borderTopWidth: first ? 0 : 1, borderTopColor: t.c.rule }}>
      <View style={{ flex: 1, flexDirection: "row", alignItems: "baseline", gap: t.space.sm }}>
        <Text variant={mono ? "mono" : "secondary"} numberOfLines={1} selectable={mono} style={[{ flexShrink: 1 }, !mono && { fontFamily: t.font.uiSemi }]}>
          {label}
        </Text>
        {detail ? (
          <Text variant="meta" tone="faint" numberOfLines={1}>
            {detail}
          </Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}
