import { View } from "react-native";

import { CostDelta } from "@/components/domain";
import { Button, Skeleton, Surface, Text } from "@/components/ui";
import { plural, usd } from "@/lib/format";
import type { Changeset } from "@/lib/types";
import { useTheme } from "@/theme";

import { budgetState } from "./cost-math";

export interface CostPendingProps {
  /** changes in the working manifest not yet deployed to this environment */
  count: number;
  /** the plan's changeset, once it has come back */
  changeset: Changeset | undefined;
  loading: boolean;
  failed: boolean;
  budgetUsd: number | undefined;
  onReview: () => void;
}

/**
 * What deploying the working manifest would do to the estimate. Proposed, not
 * applied — so it carries the vermilion rail and leads to the plan.
 */
export function CostPending({ count, changeset, loading, failed, budgetUsd, onReview }: CostPendingProps) {
  const t = useTheme();
  return (
    <Surface proposed>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md }}>
        <Text variant="label" tone="signal">
          Pending change
        </Text>
        <Text variant="meta" tone="faint" tabular>
          {`${plural(count, "change")} not deployed`}
        </Text>
      </View>
      {changeset ? (
        <PendingEffect changeset={changeset} budgetUsd={budgetUsd} />
      ) : loading && !failed ? (
        <View accessibilityLabel="Pricing the pending changes" style={{ gap: t.space.sm }}>
          <Skeleton width="85%" />
          <Skeleton width="50%" height={12} />
        </View>
      ) : (
        <Text variant="secondary" tone="mute">
          The plan for these changes did not load, so their effect on the estimate is not shown here. Open the plan to try again.
        </Text>
      )}
      <Button title="Review plan" variant="secondary" size="sm" onPress={onReview} style={{ alignSelf: "flex-start" }} />
    </Surface>
  );
}

function PendingEffect({ changeset, budgetUsd }: { changeset: Changeset; budgetUsd: number | undefined }) {
  const t = useTheme();
  const delta = changeset.totalCostDeltaUsd;
  if (Math.abs(delta) < 0.005) {
    return <Text variant="body">Deploying the working manifest would not change this estimate.</Text>;
  }

  // Where the estimate would land, and — when there is a budget — where that sits against it.
  let outcome = `The estimate would be ${usd(changeset.projectedMonthlyUsd)}/mo`;
  let overBudget = false;
  if (budgetUsd && budgetUsd > 0) {
    const budget = budgetState(changeset.projectedMonthlyUsd, budgetUsd);
    overBudget = budget.headroomUsd < 0;
    outcome += overBudget ? ` — ${usd(-budget.headroomUsd)} over the ${usd(budgetUsd)} budget` : ` — ${budget.pct}% of the ${usd(budgetUsd)} budget`;
  }
  return (
    <View style={{ gap: t.space.xs }}>
      <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: t.space.md }}>
        <Text variant="body" style={{ flex: 1 }}>
          Deploying the working manifest would change this by
        </Text>
        <CostDelta usd={delta} size="mono" />
      </View>
      <Text variant="secondary" tone={overBudget ? "warn" : "mute"} tabular>
        {`${outcome}.`}
      </Text>
    </View>
  );
}
