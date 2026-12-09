import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react-native";
import { View } from "react-native";

import { AreaChart } from "@/components/charts";
import { Icon, Text } from "@/components/ui";
import type { MetricRange, MetricSeries } from "@/lib/types";
import { useTheme } from "@/theme";

import { metricParts, metricText, readDelta } from "./observe-format";

const GLYPH = { up: ArrowUpRight, down: ArrowDownRight, flat: Minus } as const;

/**
 * One signal: what it is, where it stands now, how that compares with the
 * previous window, and its shape over the range. The figure leads; the delta
 * is toned by what the change means, not by its direction.
 */
export function MetricBlock({ series, range }: { series: MetricSeries; range: MetricRange }) {
  const t = useTheme();
  const { figure, unit } = metricParts(series.current, series.unit);
  const delta = readDelta(series.kind, series.deltaPct, range);
  const attached = unit === "%";

  return (
    <View style={{ gap: t.space.sm, paddingVertical: t.space.lg }}>
      <View accessible accessibilityLabel={`${series.label}, ${metricText(series.current, series.unit)}, ${delta.spoken}`} style={{ gap: t.space.xs }}>
        <Text variant="label" tone="faint">
          {series.label}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: t.space.md }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", gap: attached ? 0 : t.space.xs }}>
            <Text variant="title" tabular selectable>
              {figure}
            </Text>
            <Text variant={attached ? "heading" : "secondary"} tone="mute">
              {unit}
            </Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.xs, paddingBottom: t.space.xs }}>
            <Icon icon={GLYPH[delta.direction]} tone={delta.tone} size={14} strokeWidth={2} />
            <Text variant="meta" tone={delta.tone} tabular>
              {delta.text}
            </Text>
          </View>
        </View>
      </View>
      {series.points.length > 1 ? (
        <AreaChart points={series.points} height={132} tone="neutral" formatValue={(value) => metricText(value, series.unit)} />
      ) : (
        <Text variant="secondary" tone="mute">
          Not enough samples in this range to draw a line yet.
        </Text>
      )}
    </View>
  );
}
