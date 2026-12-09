import { View } from "react-native";

import { Meter } from "@/components/charts";
import { Section, Text } from "@/components/ui";
import { usd } from "@/lib/format";
import { useTheme } from "@/theme";

import { budgetState } from "./cost-math";

/** The meter leaves room past the budget so an overrun is visible instead of clipped. */
const OVERRUN_ROOM = 1.2;

/**
 * The estimate against the environment's budget. A budget is a planning limit
 * on the estimate — the copy never suggests it stops provider charges.
 */
export function CostBudget({ monthlyUsd, budgetUsd }: { monthlyUsd: number; budgetUsd: number | undefined }) {
  const t = useTheme();
  if (!budgetUsd || budgetUsd <= 0) {
    return (
      <Section title="Budget">
        <Text variant="secondary" tone="faint">
          No budget set for this environment.
        </Text>
      </Section>
    );
  }

  const { pct, tone, headroomUsd } = budgetState(monthlyUsd, budgetUsd);
  const max = budgetUsd * OVERRUN_ROOM;
  const position = `${pct}% of ${usd(budgetUsd)} budget`;
  const headroom = headroomUsd >= 0 ? `${usd(headroomUsd)} under` : `${usd(-headroomUsd)} over`;

  return (
    <Section title="Budget" footnote="A budget is a planning limit on the estimate. Zenith checks plans against it before a deploy; it does not limit what your provider bills.">
      <View accessible accessibilityLabel={`The estimate is ${position}, ${headroom}.`} style={{ gap: t.space.sm }}>
        <Meter value={Math.min(monthlyUsd, max)} max={max} marker={budgetUsd} tone={tone} />
        <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: t.space.lg }}>
          <Text variant="secondary" tone={tone === "neutral" ? "ink" : tone} tabular style={{ flexShrink: 1 }}>
            {position}
          </Text>
          <Text variant="mono" tone="mute" tabular>
            {headroom}
          </Text>
        </View>
      </View>
    </Section>
  );
}
