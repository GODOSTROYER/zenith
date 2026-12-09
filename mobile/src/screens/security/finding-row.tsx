import { ChevronDown, ChevronUp, Sparkles } from "lucide-react-native";
import { Pressable, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { EnvChip, NodeIcon, TimeAgo } from "@/components/domain";
import { Button, Chip, Icon, Surface, Text } from "@/components/ui";
import type { ManifestNode } from "@/lib/selection";
import type { Environment, ResourceKind, SecurityFinding, ServiceKind } from "@/lib/types";
import { ease, useTheme } from "@/theme";

import { SEVERITY_LABEL, STATUS_LABEL, severityTone, statusTone } from "./findings";

export interface FindingTarget {
  name: string;
  /** set when the node is still in the working manifest */
  node?: { nodeType: ManifestNode["nodeType"]; kind: ServiceKind | ResourceKind | "route" };
}

export interface FindingRowProps {
  finding: SecurityFinding;
  expanded: boolean;
  onToggle: () => void;
  target?: FindingTarget;
  environment?: Environment;
  /** viewer role: can read findings, cannot run a fix */
  readOnly: boolean;
  onAskNavigator: () => void;
  /** set when there is an environment whose plan carries this fix */
  onReviewPlan?: () => void;
  /** set when the target is a node that can be opened */
  onInspectTarget?: () => void;
}

/** How the second timestamp reads once someone has acted on a finding. */
const DECIDED_VERB: Record<Exclude<SecurityFinding["status"], "open">, string> = { fixed_pending_deploy: "Fixed", resolved: "Resolved", dismissed: "Dismissed" };

/**
 * One finding as a disclosure: severity, what it is and what it targets when
 * closed; the detail, what a fix would do and where to act when open. Nothing
 * here applies a fix — fixes are typed actions run from the web app or by the
 * Navigator, so the row only leads to the places that can.
 */
export function FindingRow({ finding, expanded, onToggle, target, environment, readOnly, onAskNavigator, onReviewPlan, onInspectTarget }: FindingRowProps) {
  const t = useTheme();
  const pendingDeploy = finding.status === "fixed_pending_deploy";
  const open = finding.status === "open";

  // Only the places that can act on a finding; nothing on this screen applies a fix.
  const actions = [
    pendingDeploy && onReviewPlan ? <Button key="plan" title="Review plan" variant="secondary" size="sm" onPress={onReviewPlan} /> : null,
    open ? <Button key="navigator" title="Ask the Navigator" variant="secondary" size="sm" icon={Sparkles} onPress={onAskNavigator} /> : null,
    onInspectTarget && target?.node ? <Button key="inspect" title={`Inspect ${target.node.nodeType}`} variant="ghost" size="sm" onPress={onInspectTarget} /> : null,
  ].filter((action) => action !== null);

  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={`${SEVERITY_LABEL[finding.severity]} severity, ${STATUS_LABEL[finding.status]}. ${finding.title}`}
        accessibilityHint={expanded ? "Hides the detail" : "Shows the detail and what can be done"}
        onPress={onToggle}
        style={({ pressed }) => ({ minHeight: 52, paddingHorizontal: t.space.lg, paddingVertical: t.space.md, gap: t.space.sm, backgroundColor: pressed ? t.c.press : "transparent" })}>
        <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: t.space.sm }}>
          <Chip label={SEVERITY_LABEL[finding.severity]} tone={severityTone(finding.severity)} />
          {open ? null : <Chip label={STATUS_LABEL[finding.status]} tone={statusTone(finding.status)} outline />}
          <View style={{ flex: 1 }} />
          <TimeAgo iso={finding.createdAt} prefix="found" />
        </View>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: t.space.md }}>
          <Text variant="bodyStrong" style={{ flex: 1 }}>
            {finding.title}
          </Text>
          <Icon icon={expanded ? ChevronUp : ChevronDown} tone="ghost" size={18} />
        </View>
        {target || environment ? (
          <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: t.space.sm }}>
            {target?.node ? <NodeIcon kind={target.node.kind} size={24} /> : null}
            {target ? (
              <Text variant={target.node ? "secondary" : "monoSmall"} tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
                {target.name}
              </Text>
            ) : null}
            {environment ? <EnvChip name={environment.name} envClass={environment.class} /> : null}
          </View>
        ) : null}
      </Pressable>

      {expanded ? (
        <Animated.View entering={FadeIn.duration(t.duration.fast).easing(ease.out)} style={{ paddingHorizontal: t.space.lg, paddingBottom: t.space.lg, gap: t.space.md }}>
          <Text variant="secondary" tone="mute" selectable>
            {finding.detail}
          </Text>

          {finding.fix ? (
            <Surface level="well" proposed={pendingDeploy} style={{ gap: t.space.xs }}>
              <Text variant="label" tone={pendingDeploy ? "signal" : "faint"}>
                {pendingDeploy ? "Fix, not yet deployed" : open ? "Prepared fix" : "Fix"}
              </Text>
              <Text variant="body">{finding.fix.label}</Text>
              {open ? (
                <Text variant="meta" tone="faint">
                  {`A fix is a typed action: planned first, then applied from the Zenith web app or by the Navigator. Nothing is applied from this screen.${readOnly ? " You have read-only access, so an editor or admin has to run it." : ""}`}
                </Text>
              ) : null}
              {pendingDeploy ? (
                <Text variant="meta" tone="faint">
                  This fix is in the working manifest. The running environment still has the problem until a deploy carries it there.
                </Text>
              ) : null}
            </Surface>
          ) : open ? (
            <Text variant="meta" tone="faint">
              No prepared fix for this one. It needs a change to the system itself.
            </Text>
          ) : null}

          {finding.status !== "open" && finding.resolvedAt ? <TimeAgo iso={finding.resolvedAt} prefix={DECIDED_VERB[finding.status]} /> : null}

          {actions.length > 0 ? <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.sm }}>{actions}</View> : null}
        </Animated.View>
      ) : null}
    </View>
  );
}
