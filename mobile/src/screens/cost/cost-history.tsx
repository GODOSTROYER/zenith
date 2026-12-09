import { BarChart } from "@/components/charts";
import { Section, Text } from "@/components/ui";
import { usd } from "@/lib/format";
import type { CostEstimate } from "@/lib/types";

import { monthLabel } from "./cost-math";

const COUNT_WORDS = ["zero", "one", "two", "three", "four", "five", "six"];

/**
 * How the estimate has moved. Every bar is an estimate for that month — the
 * same price table applied to what was deployed — and is labelled so.
 */
export function CostHistory({ history }: { history: CostEstimate["history"] }) {
  // One month is a number, not a trend; the hero already shows it.
  if (history.length < 2) return null;

  const first = history[0];
  const current = history[history.length - 1];
  const change = current.usd - first.usd;
  const since = monthLabel(first.month);
  const trend = Math.abs(change) < 0.5 ? `Unchanged since ${since}.` : `${change > 0 ? "Up" : "Down"} ${usd(Math.abs(change))}/mo since ${since}.`;

  return (
    <Section title={`Last ${COUNT_WORDS[history.length] ?? history.length} months`} footnote="Monthly estimates from the Zenith price table, not invoices. The current month is highlighted.">
      <Text variant="secondary" tone="mute" tabular>
        {trend}
      </Text>
      <BarChart data={history.map((entry, index) => ({ label: monthLabel(entry.month), value: entry.usd, highlight: index === history.length - 1 }))} formatValue={(value) => usd(value)} />
    </Section>
  );
}
