import { Children, type ReactNode } from "react";
import { View } from "react-native";

import { useTheme } from "@/theme";

/**
 * The right-hand column of a ledger row: figures and status, right-aligned and
 * stacked. Each child gets its own shrink-wrapped box so a chip that aligns
 * itself to the start still ends up flush right.
 */
export function RowAside({ children, spread }: { children: ReactNode; /** push the first and last child to the row's top and bottom */ spread?: boolean }) {
  const t = useTheme();
  return (
    <View style={[{ gap: t.space.xs }, spread && { alignSelf: "stretch", justifyContent: "space-between" }]}>
      {Children.toArray(children).map((child, index) => (
        <View key={index} style={{ alignSelf: "flex-end" }}>
          {child}
        </View>
      ))}
    </View>
  );
}
