import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { View } from "react-native";

import { CostDelta, DeployStatusPill, healthLabel, healthTone, RiskBadge, SimulatedChip, TimeAgo } from "@/components/domain";
import { Chip, Divider, ErrorNote, Section, Surface, Text } from "@/components/ui";
import { usdDelta } from "@/lib/format";
import { routes } from "@/lib/routes";
import { useTheme } from "@/theme";

import { APPROVAL_ROWS, deploymentTime, failureReason, healthDetail, placeLabel, type ApprovalNeed, type AwaitingNeed, type FailedNeed, type HealthNeed, type Need } from "./glance";
import { LedgerRow } from "./ledger-row";
import { PlaceLine } from "./place-line";
import { RowAside } from "./row-aside";

interface NeedsYouProps {
  /** most urgent first — see `needsOf` */
  needs: Need[];
  /** the approvals queue could not be read; the list below may be missing decisions */
  approvalsError: Error | null;
  onRetryApprovals: () => void;
}

/**
 * The only surface on the Overview, and it exists only when something is
 * waiting on a person. Decisions (approvals) carry the vermilion proposed
 * rail; trouble (a failed deploy, an unhealthy environment) carries its
 * status tone instead — vermilion never means "broken".
 */
export function NeedsYou({ needs, approvalsError, onRetryApprovals }: NeedsYouProps) {
  const t = useTheme();
  const router = useRouter();

  const decisions = needs.filter((need) => need.kind === "approval" || need.kind === "awaiting");
  const listed = new Set(decisions.slice(0, APPROVAL_ROWS).map((need) => need.key));
  const rows = needs.filter((need) => (need.kind !== "approval" && need.kind !== "awaiting") || listed.has(need.key));
  const hidden = decisions.length - listed.size;

  return (
    <Section
      title="Needs you"
      action={hidden > 0 ? { label: `All ${decisions.length}`, onPress: () => router.push(routes.approvals()) } : undefined}
      style={{ paddingHorizontal: t.space.gutter }}>
      {rows.length > 0 ? (
        <Surface padded={false}>
          {rows.map((need, index) => (
            <View key={need.key}>
              {index > 0 ? <Divider inset={t.space.lg} /> : null}
              {need.kind === "approval" ? (
                <ApprovalRow need={need} onPress={() => router.push(routes.approval(need.approval.id))} />
              ) : need.kind === "awaiting" ? (
                <AwaitingRow need={need} onPress={() => router.push(routes.deployment(need.deployment.id))} />
              ) : need.kind === "failed" ? (
                <FailedRow need={need} onPress={() => router.push(routes.deployment(need.deployment.id))} />
              ) : (
                <HealthRow need={need} onPress={() => router.push(routes.observe(need.project.id, need.environment.id))} />
              )}
            </View>
          ))}
        </Surface>
      ) : null}
      {approvalsError ? <ErrorNote title="Approvals did not load" error={approvalsError} onRetry={onRetryApprovals} /> : null}
    </Section>
  );
}

function ApprovalRow({ need, onPress }: { need: ApprovalNeed; onPress: () => void }) {
  const t = useTheme();
  const { approval, project, environment } = need;
  const cost = approval.costDeltaUsd === undefined ? "" : `, estimated cost ${usdDelta(approval.costDeltaUsd)}`;
  return (
    <LedgerRow inset proposed onPress={onPress} label={`Waiting for approval: ${approval.title}. ${placeLabel(project, environment)}. ${approval.risk} risk${cost}.`} hint="Opens the approval">
      <View style={{ flex: 1, gap: t.space.sm }}>
        <View style={{ gap: t.space.hair }}>
          <Text variant="bodyStrong" numberOfLines={2}>
            {approval.title}
          </Text>
          <Whereabouts need={need} since={approval.requestedAt} />
        </View>
        <Figures badge={<RiskBadge risk={approval.risk} />} costDeltaUsd={approval.costDeltaUsd} />
      </View>
    </LedgerRow>
  );
}

function AwaitingRow({ need, onPress }: { need: AwaitingNeed; onPress: () => void }) {
  const t = useTheme();
  const { deployment, project, environment } = need;
  return (
    <LedgerRow
      inset
      proposed
      onPress={onPress}
      label={`Waiting for approval: deploy to ${placeLabel(project, environment)}. ${deployment.changeSummary}. Estimated cost ${usdDelta(deployment.estCostDeltaUsd)}.`}
      hint="Opens the deployment">
      <View style={{ flex: 1, gap: t.space.sm }}>
        <View style={{ gap: t.space.hair }}>
          <Text variant="bodyStrong" numberOfLines={2}>
            {deployment.changeSummary}
          </Text>
          <Whereabouts need={need} since={deployment.createdAt} />
        </View>
        <Figures badge={<DeployStatusPill status={deployment.status} />} costDeltaUsd={deployment.estCostDeltaUsd} />
      </View>
    </LedgerRow>
  );
}

/** Where a decision applies and how long it has waited: "storefront-api · production  25m ago". */
function Whereabouts({ need, since }: { need: ApprovalNeed | AwaitingNeed; since: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
      <PlaceLine project={need.project} environment={need.environment} />
      <View style={{ flexShrink: 0 }}>
        <TimeAgo iso={since} />
      </View>
    </View>
  );
}

/** The ledger line of a decision: its risk or status on the left, the cost figure right-aligned in mono. */
function Figures({ badge, costDeltaUsd }: { badge: ReactNode; costDeltaUsd: number | undefined }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md }}>
      <View>{badge}</View>
      {costDeltaUsd === undefined ? null : <CostDelta usd={costDeltaUsd} size="mono" />}
    </View>
  );
}

function FailedRow({ need, onPress }: { need: FailedNeed; onPress: () => void }) {
  const t = useTheme();
  const { deployment, project, environment } = need;
  const reason = failureReason(deployment);
  return (
    <LedgerRow inset onPress={onPress} label={`Deploy failed: ${placeLabel(project, environment)}. ${reason}`} hint="Opens the deployment">
      <View style={{ flex: 1, gap: t.space.xs }}>
        <PlaceLine project={project} environment={environment} variant="bodyStrong" tone="ink" />
        <Text variant="secondary" tone="mute" numberOfLines={2}>
          {reason}
        </Text>
      </View>
      <RowAside>
        <DeployStatusPill status={deployment.status} />
        <TimeAgo iso={deploymentTime(deployment)} />
      </RowAside>
    </LedgerRow>
  );
}

function HealthRow({ need, onPress }: { need: HealthNeed; onPress: () => void }) {
  const t = useTheme();
  const { health, project, environment, state } = need;
  const detail = healthDetail(need);
  return (
    <LedgerRow
      inset
      onPress={onPress}
      label={`${healthLabel(state)}: ${placeLabel(project, environment)}. ${detail}${health.simulated ? " Simulated." : ""}`}
      hint="Opens health and metrics">
      <View style={{ flex: 1, gap: t.space.xs }}>
        <PlaceLine project={project} environment={environment} variant="bodyStrong" tone="ink" />
        <Text variant="secondary" tone="mute" numberOfLines={2}>
          {detail}
        </Text>
      </View>
      <RowAside>
        <Chip label={healthLabel(state)} tone={healthTone(state)} />
        {health.simulated ? <SimulatedChip /> : null}
      </RowAside>
    </LedgerRow>
  );
}
