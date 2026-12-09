/** TEMPORARY verification entry for the charts package — deleted after the check. */
import { AppRegistry, ScrollView, View } from "react-native";
import { GestureHandlerRootView } from "react-native-gesture-handler";

import { AreaChart, BarChart, Meter, RingGauge, Sparkline, StackedBar } from "@/components/charts";
import { Text } from "@/components/ui";
import { ThemeProvider, useTheme } from "@/theme";

const iso = (i: number, stepMin: number) => new Date(Date.UTC(2026, 11, 9, 6, 0) + i * stepMin * 60000).toISOString();
const latency = Array.from({ length: 60 }, (_, i) => ({ t: iso(i, 1), v: 120 + Math.sin(i / 5) * 18 + (i === 41 ? 90 : 0) + (i % 7) * 2 }));
const week = Array.from({ length: 7 }, (_, i) => ({ t: iso(i, 1440), v: [3, 9, 4, 12, 7, 15, 11][i] ?? 0 }));

function Page() {
  const t = useTheme();
  return (
    <ScrollView style={{ flex: 1, backgroundColor: t.c.ground }} contentContainerStyle={{ padding: t.space.gutter, gap: t.space.xl }}>
      <View testID="latency">
        <AreaChart points={latency} formatValue={(v) => `${Math.round(v)} ms`} />
      </View>
      <View testID="week">
        <AreaChart points={week} tone="info" height={140} />
      </View>
      <BarChart data={week.map((p, i) => ({ label: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"][i] ?? "", value: p.v, highlight: i === 5 }))} />
      <View style={{ flexDirection: "row", gap: t.space.lg, alignItems: "center" }}>
        <Sparkline points={latency.map((p) => p.v)} fill />
        <RingGauge value={0.66} tone="ok">
          <Text variant="monoSmall" tabular>
            2/3
          </Text>
        </RingGauge>
        <View style={{ flex: 1, gap: t.space.md }}>
          <Meter value={82} max={100} marker={70} tone="warn" />
          <StackedBar segments={[{ key: "db", value: 42 }, { key: "api", value: 25 }, { key: "web", value: 14 }]} />
          <Sparkline points={week.map((p) => p.v)} fluid tone="signal" />
        </View>
      </View>
      <View style={{ height: 900 }} />
    </ScrollView>
  );
}

function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider>
        <Page />
      </ThemeProvider>
    </GestureHandlerRootView>
  );
}

AppRegistry.registerComponent("charts-harness", () => App);
if (typeof document !== "undefined") {
  AppRegistry.runApplication("charts-harness", { rootTag: document.getElementById("root") });
}
