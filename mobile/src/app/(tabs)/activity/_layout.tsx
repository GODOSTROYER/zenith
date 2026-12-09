import { Stack } from "expo-router";

import { stackOptions } from "@/components/shell/stack-options";
import { useTheme } from "@/theme";

export default function TabStack() {
  const t = useTheme();
  return <Stack screenOptions={stackOptions(t, { largeTitle: true })} />;
}
