import { View } from "react-native";

import { useTheme } from "@/theme";

/** A 1px hairline rule. `inset` aligns it with the text it separates. */
export function Divider({ inset = 0 }: { inset?: number }) {
  const t = useTheme();
  return <View style={{ height: 1, backgroundColor: t.c.rule, marginLeft: inset }} />;
}
