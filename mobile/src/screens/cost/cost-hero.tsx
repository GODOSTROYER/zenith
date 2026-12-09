import { View } from "react-native";

import { EnvChip, EstimateChip, RevisionTag } from "@/components/domain";
import { Chip, Text } from "@/components/ui";
import { usd } from "@/lib/format";
import type { Environment } from "@/lib/types";
import { useTheme } from "@/theme";

/**
 * The focal element of the Cost screen: what this environment is estimated to
 * cost each month, which manifest that prices, and what the number is not.
 */
export function CostHero({ environment, revisionNumber, monthlyUsd }: { environment: Environment; revisionNumber: number | undefined; monthlyUsd: number }) {
  const t = useTheme();
  const figure = usd(monthlyUsd);
  return (
    <View style={{ gap: t.space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: t.space.sm }}>
        <EnvChip name={environment.name} envClass={environment.class} />
        {!environment.deployedRevisionId ? <Chip label="Not deployed" outline /> : null}
        {environment.deployedRevisionId && revisionNumber !== undefined ? <RevisionTag number={revisionNumber} /> : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
        <View accessible accessibilityLabel={`Estimated ${figure} per month`} style={{ flexDirection: "row", alignItems: "baseline", gap: t.space.xs }}>
          <Text variant="figure" tabular selectable>
            {figure}
          </Text>
          <Text variant="body" tone="faint">
            /mo
          </Text>
        </View>
        <EstimateChip />
      </View>
      <Text variant="secondary" tone="mute">
        Estimated from the Zenith price table for this environment’s manifest. Your provider’s bill is the source of truth.
      </Text>
    </View>
  );
}
