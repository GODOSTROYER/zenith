import { ArrowRight } from "lucide-react-native";
import { View } from "react-native";

import { CostDelta, EnvChip, EstimateChip, RevisionTag, RiskBadge, SimulatedChip } from "@/components/domain";
import { Chip, Icon, Text } from "@/components/ui";
import { rev, usd, usdDelta } from "@/lib/format";
import type { DeployPlan, Environment } from "@/lib/types";
import { useTheme } from "@/theme";

export interface PlanSummaryProps {
  plan: DeployPlan;
  environment: Environment | undefined;
  projectName: string | undefined;
  /** number of the revision the environment runs now */
  fromNumber: number | undefined;
  /** set when this plan rolls back: the revision it returns to */
  rollbackNumber?: number;
  rollback: boolean;
}

/**
 * What and where in one line, then the screen's focal element: the projected
 * monthly cost. Always labelled an estimate; the delta sits beside it.
 */
export function PlanSummary({ plan, environment, projectName, fromNumber, rollbackNumber, rollback }: PlanSummaryProps) {
  const t = useTheme();
  const { changeset } = plan;
  const envName = environment?.name ?? "this environment";
  const budget = environment?.policies.budgetUsdMonthly;
  const over = budget === undefined ? 0 : changeset.projectedMonthlyUsd - budget;
  const row = { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.sm } as const;

  return (
    <View style={{ gap: t.space.xl }}>
      <View style={{ gap: t.space.sm }}>
        <View accessible accessibilityRole="header" accessibilityLabel={rollback ? `Roll back ${envName} to ${rev(rollbackNumber)}` : `Deploy to ${envName}`} style={row}>
          <Text variant="heading">{rollback ? "Roll back" : "Deploy to"}</Text>
          {environment ? <EnvChip name={environment.name} envClass={environment.class} /> : <Text variant="heading">{envName}</Text>}
          {rollback ? (
            <>
              <Text variant="heading">to</Text>
              <RevisionTag number={rollbackNumber} />
            </>
          ) : null}
        </View>
        <View style={row}>
          {projectName ? (
            <Text variant="secondary" tone="mute">
              {projectName}
            </Text>
          ) : null}
          {plan.fromRevisionId ? (
            <RevisionTag number={fromNumber} />
          ) : (
            <Text variant="secondary" tone="mute">
              Nothing deployed yet
            </Text>
          )}
          <Icon icon={ArrowRight} tone="faint" size={14} />
          {rollback ? <RevisionTag number={rollbackNumber} tone="signal" /> : <Chip label="working manifest" tone="signal" mono />}
        </View>
      </View>

      <View style={{ gap: t.space.sm }}>
        <View style={row}>
          <Text variant="label" tone="faint">
            Projected monthly
          </Text>
          <EstimateChip />
        </View>
        <View
          accessible
          accessibilityLabel={`Projected monthly estimate ${usd(changeset.projectedMonthlyUsd)} per month, ${usdDelta(changeset.totalCostDeltaUsd)}`}
          style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", columnGap: t.space.sm }}>
          <Text variant="figure" tabular selectable>
            {usd(changeset.projectedMonthlyUsd)}
          </Text>
          <Text variant="secondary" tone="mute">
            /mo
          </Text>
          <View style={{ marginLeft: t.space.sm }}>
            <CostDelta usd={changeset.totalCostDeltaUsd} size="secondary" bare />
          </View>
        </View>
        {budget !== undefined ? (
          <Text variant="meta" tone={over > 0 ? "warn" : "faint"} tabular>
            {over > 0 ? `Over the ${usd(budget)}/mo budget by ${usd(over)}.` : `Within the ${usd(budget)}/mo budget.`}
          </Text>
        ) : null}
        <View style={[row, { marginTop: t.space.xs }]}>
          <RiskBadge risk={plan.risk} />
          {plan.approvalRequired ? <Chip label="Approval required" tone="prod" outline /> : null}
          {plan.simulated ? <SimulatedChip /> : null}
        </View>
      </View>
    </View>
  );
}
