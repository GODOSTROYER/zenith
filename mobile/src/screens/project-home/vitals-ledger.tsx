import { useRouter } from "expo-router";
import { View } from "react-native";

import { Meter, Sparkline } from "@/components/charts";
import { EstimateChip, HealthDot, healthLabel } from "@/components/domain";
import { Row, RowGroup, Section, Skeleton, Text } from "@/components/ui";
import { compact, timeAgo, usd } from "@/lib/format";
import { routes } from "@/lib/routes";
import type { CostEstimate, EnvironmentHealth, MetricKind, MetricSeries } from "@/lib/types";
import { useTheme } from "@/theme";

import type { Loadable } from "./environment-status";

const SPARK_WIDTH = 64;
const SPARK_HEIGHT = 24;
const METER_WIDTH = 96;

/** A ledger figure: mono, tabular, ink — with its unit stepped back. */
function Figure({ value, unit }: { value: string; unit?: string }) {
  return (
    <Text variant="mono" tabular>
      {value}
      {unit ? (
        <Text variant="mono" tone="faint" tabular>
          {unit}
        </Text>
      ) : null}
    </Text>
  );
}

/** Stands in for a figure that is loading, failed, or has nothing to report. */
function NoFigure({ loading, failed }: { loading: boolean; failed: boolean }) {
  if (loading) return <Skeleton width={SPARK_WIDTH} height={14} />;
  return (
    <Text variant={failed ? "meta" : "mono"} tone="faint">
      {failed ? "Unavailable" : "—"}
    </Text>
  );
}

function healthSentence(health: EnvironmentHealth): string {
  if (health.state === "not_deployed" || health.state === "unknown" || health.services.length === 0) return healthLabel(health.state);
  const healthy = health.services.filter((service) => service.state === "healthy").length;
  return `${healthy} of ${health.services.length} healthy`;
}

/** The environment-wide series of a kind; a per-service one only if that is all there is. */
const seriesOf = (all: MetricSeries[] | undefined, kind: MetricKind) => all?.find((series) => series.kind === kind && !series.serviceId) ?? all?.find((series) => series.kind === kind);

function MetricFigure({ series, format, loading, failed }: { series: MetricSeries | undefined; format: (value: number) => string; loading: boolean; failed: boolean }) {
  const t = useTheme();
  if (!series) return <NoFigure loading={loading} failed={failed} />;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
      {series.points.length > 1 ? <Sparkline points={series.points.map((point) => point.v)} width={SPARK_WIDTH} height={SPARK_HEIGHT} tone="neutral" /> : null}
      <Figure value={format(series.current)} unit={` ${series.unit}`} />
    </View>
  );
}

export interface VitalsLedgerProps {
  projectId: string;
  environmentId: string;
  health: Loadable<EnvironmentHealth>;
  /** the 24h series for the environment */
  metrics: Loadable<MetricSeries[]>;
  cost: Loadable<CostEstimate>;
}

/**
 * One ruled ledger instead of a grid of metric cards: label left, figure right,
 * every row a way into the screen that explains the number.
 */
export function VitalsLedger({ projectId, environmentId, health, metrics, cost }: VitalsLedgerProps) {
  const t = useTheme();
  const router = useRouter();

  const requests = seriesOf(metrics.data, "requests");
  const latency = seriesOf(metrics.data, "latency_p95");
  const estimate = cost.data;
  const budget = estimate?.budgetUsdMonthly;
  const overBudget = !!estimate && !!budget && estimate.monthlyUsd > budget;

  const windowNote = (series: MetricSeries | undefined) => (series?.simulated ? "Last 24h · simulated" : "Last 24h");
  const costNote = !estimate
    ? "Per month"
    : !budget
      ? "Per month, no budget set"
      : overBudget
        ? `${usd(estimate.monthlyUsd - budget)} over the ${usd(budget)} budget`
        : `${Math.round((estimate.monthlyUsd / budget) * 100)}% of the ${usd(budget)} budget`;

  const anyFailed = health.failed || metrics.failed || cost.failed;
  const anySimulated = !!health.data?.simulated || !!requests?.simulated || !!latency?.simulated;
  const footnote = anyFailed
    ? "Some vitals could not be loaded. Pull down to try again."
    : anySimulated
      ? "Simulated figures come from the sandbox engine, not from real traffic."
      : undefined;

  const toObserve = () => router.push(routes.observe(projectId, environmentId));

  return (
    <Section title="Vitals" footnote={footnote}>
      <RowGroup>
        <Row
          title="Health"
          subtitle={health.data && health.data.state !== "not_deployed" ? `Checked ${timeAgo(health.data.checkedAt)}${health.data.simulated ? " · simulated" : ""}` : "Service checks"}
          onPress={toObserve}
          trailing={
            health.data ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
                <HealthDot state={health.data.state} />
                <Figure value={healthSentence(health.data)} />
              </View>
            ) : (
              <NoFigure loading={health.loading} failed={health.failed} />
            )
          }
        />
        <Row
          title="Requests"
          subtitle={windowNote(requests)}
          onPress={toObserve}
          trailing={<MetricFigure series={requests} format={compact} loading={metrics.loading} failed={metrics.failed} />}
        />
        <Row
          title="p95 latency"
          subtitle={windowNote(latency)}
          onPress={toObserve}
          trailing={<MetricFigure series={latency} format={(value) => `${Math.round(value)}`} loading={metrics.loading} failed={metrics.failed} />}
        />
        <Row
          title="Cost"
          subtitle={costNote}
          onPress={() => router.push(routes.cost(projectId, environmentId))}
          trailing={
            estimate ? (
              <View style={{ alignItems: "flex-end", gap: t.space.sm }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
                  <EstimateChip />
                  <Figure value={usd(estimate.monthlyUsd)} unit="/mo" />
                </View>
                {budget ? (
                  <View accessibilityLabel="Estimated monthly cost against the budget" style={{ width: METER_WIDTH }}>
                    <Meter value={estimate.monthlyUsd} max={overBudget ? estimate.monthlyUsd : budget} marker={overBudget ? budget : undefined} tone={overBudget ? "warn" : "neutral"} />
                  </View>
                ) : null}
              </View>
            ) : (
              <NoFigure loading={cost.loading} failed={cost.failed} />
            )
          }
        />
      </RowGroup>
    </Section>
  );
}
