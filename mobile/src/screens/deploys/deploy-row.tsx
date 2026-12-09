import { Pressable, View } from "react-native";

import { ActorDot, CostDelta, DeployStatusPill, RevisionTag, deployLabel } from "@/components/domain";
import { Chip, Text } from "@/components/ui";
import { clock, duration, rev } from "@/lib/format";
import { isTerminal } from "@/lib/queries";
import type { Deployment } from "@/lib/types";
import { useTheme } from "@/theme";

export interface DeployRowProps {
  deployment: Deployment;
  /** resolved from the project's revisions; undefined renders "—" */
  revisionNumber: number | undefined;
  /** this is the deployment the environment is running on */
  current: boolean;
  /** first row under a day label: the label's rule already separates it */
  firstOfDay: boolean;
  onPress: () => void;
}

/** How long it ran — or has been running. Nothing when it never started or the end was not recorded. */
function ranFor(deployment: Deployment): string | undefined {
  if (!deployment.startedAt) return undefined;
  if (deployment.endedAt) return duration(deployment.startedAt, deployment.endedAt);
  return isTerminal(deployment.status) ? undefined : `${duration(deployment.startedAt)} so far`;
}

/** One deployment in the ledger: outcome and revision, what changed, who and how long, cost delta. */
export function DeployRow({ deployment, revisionNumber, current, firstOfDay, onPress }: DeployRowProps) {
  const t = useTheme();
  const ran = ranFor(deployment);
  const summary = deployment.changeSummary.trim() || "No change summary recorded.";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${deployLabel(deployment.status)}${current ? ", current" : ""}, ${rev(revisionNumber)}, ${summary} By ${deployment.actor.name} at ${clock(deployment.createdAt)}`}
      accessibilityHint="Opens the deployment"
      onPress={onPress}
      style={({ pressed }) => ({ paddingHorizontal: t.space.gutter, backgroundColor: pressed ? t.c.press : "transparent" })}>
      <View style={{ minHeight: t.hit, paddingVertical: t.space.md, gap: t.space.sm, borderTopWidth: firstOfDay ? 0 : 1, borderTopColor: t.c.rule }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
          <DeployStatusPill status={deployment.status} />
          <RevisionTag number={revisionNumber} />
          {current ? <Chip label="Current" tone="ok" outline /> : null}
          <View style={{ flex: 1 }} />
          <Text variant="monoSmall" tone="faint" tabular>
            {clock(deployment.createdAt)}
          </Text>
        </View>

        <Text variant="body" tone={deployment.changeSummary.trim() ? "ink" : "mute"} numberOfLines={2}>
          {summary}
        </Text>

        {deployment.error ? (
          <Text variant="secondary" tone="err" numberOfLines={2}>
            {deployment.error}
          </Text>
        ) : null}

        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
          <View style={{ flexShrink: 1 }}>
            <ActorDot actor={deployment.actor} />
          </View>
          {ran ? (
            <Text variant="meta" tone="faint" tabular>
              {`· ${ran}`}
            </Text>
          ) : null}
          <View style={{ flex: 1 }} />
          <CostDelta usd={deployment.estCostDeltaUsd} size="mono" />
        </View>
      </View>
    </Pressable>
  );
}
