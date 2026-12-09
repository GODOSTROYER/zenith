import { View } from "react-native";

import { StackedBar } from "@/components/charts";
import { NodeIcon } from "@/components/domain";
import { Row, RowGroup, Section, StatusDot, Text } from "@/components/ui";
import { usd } from "@/lib/format";
import type { CostLine } from "@/lib/types";
import { useTheme } from "@/theme";

import { lineTone, shareLabel, sortLines } from "./cost-math";

/**
 * "Where it goes": one bar split across the nodes, then the same nodes as a
 * ruled ledger, largest first — bar order and ledger order are the same order.
 */
export function CostBreakdown({ lines, totalUsd, onOpenNode }: { lines: CostLine[]; totalUsd: number; onOpenNode: (nodeId: string) => void }) {
  const t = useTheme();
  const sorted = sortLines(lines);
  // One precision for the whole column, so the figures line up as a ledger.
  const cents = sorted.some((line) => !Number.isInteger(line.monthlyUsd));
  const sum = (group: CostLine[]) => group.reduce((total, line) => total + line.monthlyUsd, 0);
  const services = sorted.filter((line) => line.nodeType === "service");
  const rest = sorted.filter((line) => line.nodeType !== "service");
  const legend = [
    { key: "services", label: "Services", tone: "info" as const, usd: sum(services), present: services.length > 0 },
    { key: "rest", label: rest.some((line) => line.nodeType === "route") ? "Resources and routes" : "Resources", tone: "neutral" as const, usd: sum(rest), present: rest.length > 0 },
  ].filter((entry) => entry.present);

  return (
    <Section title="Where it goes" footnote="Each share is of this environment’s monthly estimate. Open a line to inspect that node.">
      <View accessible accessibilityLabel={legend.map((entry) => `${entry.label} ${usd(entry.usd)} per month`).join(", ")} style={{ gap: t.space.sm, paddingBottom: t.space.xs }}>
        <StackedBar segments={sorted.filter((line) => line.monthlyUsd > 0).map((line) => ({ key: line.nodeId, value: line.monthlyUsd, tone: lineTone(line) }))} />
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: t.space.lg, rowGap: t.space.xs }}>
          {legend.map((entry) => (
            <View key={entry.key} style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
              <StatusDot tone={entry.tone} />
              <Text variant="meta" tone="mute" tabular>
                {`${entry.label} ${usd(entry.usd)}`}
              </Text>
            </View>
          ))}
        </View>
      </View>
      <RowGroup>
        {sorted.map((line) => (
          <Row
            key={line.nodeId}
            title={line.nodeName}
            subtitle={line.detail}
            leading={<NodeIcon kind={line.kind} size={32} />}
            trailing={
              <View style={{ alignItems: "flex-end" }}>
                <Text variant="mono" tabular>
                  {usd(line.monthlyUsd, { cents })}
                  <Text variant="mono" tone="faint">
                    /mo
                  </Text>
                </Text>
                <Text variant="meta" tone="faint" tabular>
                  {shareLabel(line.monthlyUsd, totalUsd)}
                </Text>
              </View>
            }
            onPress={() => onOpenNode(line.nodeId)}
          />
        ))}
      </RowGroup>
    </Section>
  );
}
