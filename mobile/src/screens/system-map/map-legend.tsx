import type { ReactNode } from "react";
import { View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";
import Svg, { Line } from "react-native-svg";

import { HealthDot } from "@/components/domain";
import { Text } from "@/components/ui";
import type { HealthState, Ownership } from "@/lib/types";
import { useTheme } from "@/theme";

import { OWNERSHIP_LABEL } from "./graph-model";
import { RAIL } from "./metrics";

const OWNERSHIPS: Ownership[] = ["managed", "referenced", "external"];
const HEALTH: { state: HealthState; label: string }[] = [
  { state: "healthy", label: "Healthy" },
  { state: "degraded", label: "Degraded" },
  { state: "down", label: "Down" },
  { state: "unknown", label: "Unknown" },
  { state: "not_deployed", label: "Not deployed" },
];

function LegendItem({ label, children }: { label: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
      {children}
      <Text variant="meta" tone="mute">
        {label}
      </Text>
    </View>
  );
}

/** How to read the map: the same marks the tiles and bindings use, each with its word. */
export function MapLegend({ environmentName }: { environmentName?: string }) {
  const t = useTheme();
  const swatch = { width: t.space.gutter, height: t.space.lg - t.space.hair, borderRadius: t.radius.chip - t.space.hair, borderCurve: "continuous" as const, borderWidth: 1, overflow: "hidden" as const };
  const line = { width: t.space.xl, height: t.space.sm };
  const row = { flexDirection: "row" as const, flexWrap: "wrap" as const, columnGap: t.space.lg, rowGap: t.space.sm };

  return (
    <Animated.View entering={FadeIn.duration(t.duration.fast)} accessibilityLabel="Legend" style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xs, gap: t.space.sm }}>
      <View style={row}>
        {OWNERSHIPS.map((ownership) => (
          <LegendItem key={ownership} label={OWNERSHIP_LABEL[ownership]}>
            <View
              style={[
                swatch,
                ownership === "managed" ? { borderColor: t.c.rule, backgroundColor: t.c.surface } : { borderColor: t.c.controlRule, borderStyle: "dashed", backgroundColor: t.c.ground },
              ]}
            />
          </LegendItem>
        ))}
        <LegendItem label="Proposed">
          <View style={[swatch, { borderColor: t.c.rule, backgroundColor: t.c.surface }]}>
            <View style={{ width: RAIL, flex: 1, backgroundColor: t.c.signal }} />
          </View>
        </LegendItem>
      </View>

      <View style={row}>
        {HEALTH.map((item) => (
          <LegendItem key={item.state} label={item.label}>
            <HealthDot state={item.state} />
          </LegendItem>
        ))}
      </View>

      <View style={row}>
        <LegendItem label="Binding">
          <Svg width={line.width} height={line.height}>
            <Line x1={0} x2={line.width} y1={line.height / 2} y2={line.height / 2} stroke={t.c.ruleStrong} strokeWidth={1.25} />
          </Svg>
        </LegendItem>
        <LegendItem label="Deploying now">
          <Svg width={line.width} height={line.height}>
            <Line x1={0} x2={line.width} y1={line.height / 2} y2={line.height / 2} stroke={t.c.info} strokeWidth={1.25} strokeDasharray={[5, 5]} strokeLinecap="round" />
          </Svg>
        </LegendItem>
      </View>

      <Text variant="meta" tone="faint">
        {`Zenith operates managed nodes only; referenced and external ones are drawn, not touched. Proposed means the node differs from what ${environmentName ?? "the environment"} runs. Nothing changes until you deploy.`}
      </Text>
    </Animated.View>
  );
}
