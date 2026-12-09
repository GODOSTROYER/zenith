import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { ActorDot, CostDelta, EnvChip, RiskBadge, TimeAgo } from "@/components/domain";
import { Divider, Icon, Skeleton, Surface, Text } from "@/components/ui";
import type { Approval, Environment } from "@/lib/types";
import { useTheme } from "@/theme";

export interface ApprovalRowProps {
  approval: Approval;
  /** undefined while the workspace is still loading */
  projectName: string | undefined;
  environment: Environment | undefined;
  onPress: () => void;
}

export const approvalKindLabel = (approval: Pick<Approval, "kind">) => (approval.kind === "navigator_step" ? "Navigator step" : "Deployment");

/**
 * One thing waiting on a decision. It is proposed, not applied, so it carries
 * the vermilion rail; the Navigator's own colour marks only its name.
 */
export function ApprovalRow({ approval, projectName, environment, onPress }: ApprovalRowProps) {
  const t = useTheme();
  const kind = approvalKindLabel(approval);
  const where = [projectName, environment?.name].filter(Boolean).join(", ");

  return (
    <Surface proposed padded={false}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${kind}: ${approval.title}.${where ? ` ${where}.` : ""} ${approval.risk} risk. Requested by ${approval.requestedBy.name}.`}
        accessibilityHint="Opens the decision"
        onPress={onPress}
        style={({ pressed }) => ({ padding: t.space.lg, gap: t.space.md, backgroundColor: pressed ? t.c.press : "transparent" })}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md }}>
          <Text variant="label" tone={approval.kind === "navigator_step" ? "nav" : "faint"}>
            {kind}
          </Text>
          <TimeAgo iso={approval.requestedAt} />
        </View>

        <View style={{ gap: t.space.xs }}>
          <Text variant="heading" numberOfLines={2}>
            {approval.title}
          </Text>
          {approval.summary ? (
            <Text variant="secondary" tone="mute" numberOfLines={2}>
              {approval.summary}
            </Text>
          ) : null}
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.sm }}>
          {projectName === undefined ? (
            <Skeleton width={96} height={14} />
          ) : (
            <Text variant="secondary" numberOfLines={1} style={{ flexShrink: 1 }}>
              {projectName}
            </Text>
          )}
          {environment ? <EnvChip name={environment.name} envClass={environment.class} /> : null}
          <RiskBadge risk={approval.risk} />
          {approval.costDeltaUsd === undefined ? null : (
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: t.space.xs }}>
              <CostDelta usd={approval.costDeltaUsd} size="mono" />
              <Text variant="meta" tone="faint">
                estimate
              </Text>
            </View>
          )}
        </View>

        <Divider />

        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md }}>
          <ActorDot actor={approval.requestedBy} />
          <Icon icon={ChevronRight} tone="ghost" size={16} strokeWidth={2} />
        </View>
      </Pressable>
    </Surface>
  );
}
