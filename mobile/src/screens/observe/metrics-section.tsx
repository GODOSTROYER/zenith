import { ActivityIndicator, View } from "react-native";
import Animated from "react-native-reanimated";

import { SimulatedChip } from "@/components/domain";
import { Divider, ErrorNote, FilterChips, SegmentedControl, Skeleton, Text } from "@/components/ui";
import type { MetricRange, ServiceHealth } from "@/lib/types";
import { ease, useTheme } from "@/theme";

import { MetricBlock } from "./metric-block";
import type { EnvironmentMetrics } from "./use-environment-metrics";

const RANGES: { value: MetricRange; label: string }[] = [
  { value: "1h", label: "1h" },
  { value: "24h", label: "24h" },
  { value: "7d", label: "7d" },
];

/** FilterChips needs a string for "no service"; no service id can contain a space. */
const ALL = "all services";

export interface MetricsSectionProps {
  metrics: EnvironmentMetrics;
  range: MetricRange;
  onRangeChange: (next: MetricRange) => void;
  services: ServiceHealth[];
  /** service the charts are scoped to; undefined = the whole environment */
  scope: string | undefined;
  onScopeChange: (serviceId: string | undefined) => void;
}

/**
 * The charts and the two controls that change them (range, service scope).
 * A change of range or scope keeps the previous charts on screen, dimmed,
 * until the new ones arrive — they are never blanked.
 */
export function MetricsSection({ metrics, range, onRangeChange, services, scope, onScopeChange }: MetricsSectionProps) {
  const t = useTheme();
  const { series } = metrics;
  const scopeName = services.find((service) => service.serviceId === scope)?.name;

  return (
    <View style={{ gap: t.space.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, minHeight: 24 }}>
        <Text variant="label" tone="faint" accessibilityRole="header">
          Metrics
        </Text>
        {series?.some((item) => item.simulated) ? <SimulatedChip /> : null}
        <View style={{ flex: 1 }} />
        {metrics.updating ? (
          <View accessibilityLiveRegion="polite" style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
            <ActivityIndicator size="small" color={t.c.inkFaint} />
            <Text variant="meta" tone="faint">
              Updating
            </Text>
          </View>
        ) : null}
      </View>

      <SegmentedControl options={RANGES} value={range} onChange={onRangeChange} />
      <FilterChips
        options={[{ value: ALL, label: "All services" }, ...services.map((service) => ({ value: service.serviceId, label: service.name }))]}
        value={scope ?? ALL}
        onChange={(next) => onScopeChange(next === ALL ? undefined : next)}
      />

      {metrics.pending ? (
        <View style={{ gap: t.space.xl, paddingTop: t.space.lg }}>
          {[0, 1].map((index) => (
            <View key={index} style={{ gap: t.space.sm }}>
              <Skeleton width="30%" height={12} />
              <Skeleton width="45%" height={32} />
              <Skeleton height={132} radius={t.radius.control} />
            </View>
          ))}
        </View>
      ) : !series ? (
        <ErrorNote error={metrics.error} onRetry={() => void metrics.refetch()} title="Metrics could not be loaded" />
      ) : series.length === 0 ? (
        <Text variant="secondary" tone="mute" style={{ paddingVertical: t.space.lg }}>
          {scopeName ? `No metrics reported for ${scopeName} in this range.` : "No metrics reported in this range."}
        </Text>
      ) : (
        <Animated.View style={{ opacity: metrics.updating ? 0.5 : 1, transitionProperty: "opacity", transitionDuration: t.duration.fast, transitionTimingFunction: ease.cssOut }}>
          {series.map((item, index) => (
            <View key={`${item.kind}:${item.serviceId ?? ""}`}>
              {index > 0 ? <Divider /> : null}
              <MetricBlock series={item} range={metrics.shownRange} />
            </View>
          ))}
        </Animated.View>
      )}

      {series && metrics.error ? (
        <Text variant="meta" tone="warn" selectable>
          {`Could not refresh metrics: ${metrics.error.message} Showing the last values loaded.`}
        </Text>
      ) : null}
    </View>
  );
}
