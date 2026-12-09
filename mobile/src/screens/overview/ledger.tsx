import { Children, type ReactNode } from "react";
import { View } from "react-native";

import { Divider } from "@/components/ui";
import { useTheme } from "@/theme";

/**
 * A ruled list on the ground: a hairline above, between and below its rows.
 * It bleeds through the screen gutter so a pressed row highlights edge to
 * edge, while the rules stay aligned with the text column. Place it inside a
 * container padded by `space.gutter` and fill it with `LedgerRow`s.
 */
export function Ledger({ children }: { children: ReactNode }) {
  const t = useTheme();
  const rows = Children.toArray(children);
  const rule = (
    <View style={{ paddingHorizontal: t.space.gutter }}>
      <Divider />
    </View>
  );

  return (
    <View style={{ marginHorizontal: -t.space.gutter }}>
      {rows.map((row, index) => (
        <View key={index}>
          {rule}
          {row}
        </View>
      ))}
      {rule}
    </View>
  );
}
