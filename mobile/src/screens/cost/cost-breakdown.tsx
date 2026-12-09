import { View } from "react-native";

import { StackedBar } from "@/components/charts";
import { NodeIcon } from "@/components/domain";
import { Row, RowGroup, Section, Text } from "@/components/ui";
import { usd } from "@/lib/format";
import type { CostLine } from "@/lib/types";
import { useTheme } from "@/theme";

import { shareLabel, sortLines } from "./cost-math";

/**
 * "Where it goes": one bar split across the nodes, then the same nodes as a
 * ruled ledger, largest first — bar order and ledger order are the same order.
 */
export function CostBreakdown({ lines, totalUsd, onOpenNode }: { lines: CostLine[]; totalUsd: number; onOpenNode: (nodeId: string) => void }) {
  const t = useTheme();
  const sorted = sortLines(lines);
  // One precision for the whole column, so the figures line up as a ledger.
  const cents = sorted.some((line) => !Number.isInteger(line.monthlyUsd));
  const sum = (nodeType: CostLine["nodeType"]) => sorted.reduce((total, line) => (line.nodeType === nodeType ? total + line.monthlyUsd : total), 0);
  // The split a ledger of nodes does not show at a glance: what runs your code against what it uses.
  const split = [
    { label: "Services", usd: sum("service") },
    { label: "Resources", usd: sum("resource") },
    { label: "Routes", usd: sum("route") },
  ].filter((group) => group.usd > 0);
  const priced = sorted.filter((line) => line.monthlyUsd > 0);

  return (
    <Section title="Where it goes" footnote="Each share is of this environment’s monthly estimate. Open a line to inspect that node.">
      <View style={{ gap: t.space.sm, paddingBottom: t.space.xs }}>
        {/* No tones: the segments are parts of one whole, darkest first, in the same order as the ledger below. */}
        <StackedBar
          segments={priced.map((line) => ({ key: line.nodeId, value: line.monthlyUsd }))}
          accessibilityLabel={`Estimate by node, largest first: ${priced.map((line) => `${line.nodeName} ${usd(line.monthlyUsd)}`).join(", ")}`}
        />
        {split.length > 1 ? (
          <Text variant="meta" tone="mute" tabular>
            {split.map((group) => `${group.label} ${usd(group.usd)}`).join("  ·  ")}
          </Text>
        ) : null}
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
