import type { ReactNode } from "react";
import { View } from "react-native";

import { ActorDot, CostDelta, EnvChip, EstimateChip, RiskBadge, TimeAgo } from "@/components/domain";
import { Divider, Skeleton, Text } from "@/components/ui";
import type { Approval, Environment } from "@/lib/types";
import { useTheme } from "@/theme";

export interface ApprovalFactsProps {
  approval: Approval;
  /** undefined while the workspace is still loading */
  projectName: string | undefined;
  environment: Environment | undefined;
}

/** The decision's ledger: where, how risky, what it costs, who asked and when. */
export function ApprovalFacts({ approval, projectName, environment }: ApprovalFactsProps) {
  const t = useTheme();
  const facts: { label: string; value: ReactNode }[] = [
    {
      label: "Project",
      value:
        projectName === undefined ? (
          <Skeleton width={120} height={14} />
        ) : (
          <Text variant="secondary" selectable numberOfLines={1} style={{ flexShrink: 1 }}>
            {projectName}
          </Text>
        ),
    },
  ];
  if (environment) facts.push({ label: "Environment", value: <EnvChip name={environment.name} envClass={environment.class} /> });
  facts.push({ label: "Risk", value: <RiskBadge risk={approval.risk} /> });
  if (approval.costDeltaUsd !== undefined) {
    facts.push({
      label: "Cost",
      value: (
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
          <CostDelta usd={approval.costDeltaUsd} size="mono" bare />
          <EstimateChip />
        </View>
      ),
    });
  }
  facts.push({ label: "Requested by", value: <ActorDot actor={approval.requestedBy} /> });
  facts.push({ label: "Requested", value: <TimeAgo iso={approval.requestedAt} tone="mute" /> });

  return (
    <View>
      {facts.map((fact, index) => (
        <View key={fact.label}>
          {index > 0 ? <Divider /> : null}
          <View style={{ minHeight: t.hit, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.lg }}>
            <Text variant="secondary" tone="mute">
              {fact.label}
            </Text>
            {fact.value}
          </View>
        </View>
      ))}
    </View>
  );
}
