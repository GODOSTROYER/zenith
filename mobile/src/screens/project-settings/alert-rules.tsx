import { useState } from "react";
import { View } from "react-native";

import { EnvChip } from "@/components/domain";
import { RowGroup, SwitchRow, Text, useToast } from "@/components/ui";
import type { ZenithError } from "@/lib/client/contract";
import { useSetAlertRuleEnabled } from "@/lib/queries";
import type { AlertRule, Environment, PublicAlertChannel } from "@/lib/types";
import { useTheme } from "@/theme";

import { ruleDelivery, ruleLabel } from "./settings-labels";

export interface AlertRulesProps {
  projectId: string;
  rules: AlertRule[];
  environments: Environment[];
  /** undefined until the workspace's channels are known; delivery is not guessed */
  channels: PublicAlertChannel[] | undefined;
  /** why this member cannot switch a rule; undefined when they can */
  lockedReason: string | undefined;
  /** re-read the rules after a change, so the switch settles on what the server holds */
  onChanged: () => Promise<unknown>;
}

/**
 * Alert rules, grouped by environment, each one a switch.
 * The switch moves at once; if the server refuses, it moves back and says why.
 */
export function AlertRules({ projectId, rules, environments, channels, lockedReason, onChanged }: AlertRulesProps) {
  const t = useTheme();
  const toast = useToast();
  const setEnabled = useSetAlertRuleEnabled(projectId);
  /** rule id → the value the user just asked for, held until the server answers */
  const [asked, setAsked] = useState<Record<string, boolean>>({});

  const settle = (ruleId: string) =>
    setAsked((current) => {
      const { [ruleId]: _settled, ...rest } = current;
      return rest;
    });

  const toggle = (rule: AlertRule, next: boolean) => {
    // One request per rule at a time; the switch already shows what was asked.
    if (rule.id in asked) return;
    setAsked((current) => ({ ...current, [rule.id]: next }));
    setEnabled
      .mutateAsync({ ruleId: rule.id, enabled: next })
      .then(onChanged)
      .catch((failure: ZenithError) => {
        toast.show({ title: `${ruleLabel(rule)} is still ${rule.enabled ? "on" : "off"}`, body: failure.fix ? `${failure.message} ${failure.fix}` : failure.message, tone: "err" });
      })
      .finally(() => settle(rule.id));
  };

  const groups = environments.map((environment) => ({ environment, rules: rules.filter((rule) => rule.environmentId === environment.id) })).filter((group) => group.rules.length > 0);

  if (groups.length === 0) {
    return (
      <Text variant="secondary" tone="faint">
        No alert rules yet. Create one on the web under Observe; it appears here with a switch.
      </Text>
    );
  }

  return (
    <View style={{ gap: t.space.lg }}>
      {groups.map(({ environment, rules: environmentRules }) => (
        <View key={environment.id} style={{ gap: t.space.sm }}>
          <EnvChip name={environment.name} envClass={environment.class} />
          <RowGroup>
            {environmentRules.map((rule) => (
              <SwitchRow
                key={rule.id}
                title={ruleLabel(rule)}
                subtitle={channels ? ruleDelivery(rule, channels) : undefined}
                value={asked[rule.id] ?? rule.enabled}
                disabled={!!lockedReason}
                onValueChange={(next) => toggle(rule, next)}
              />
            ))}
          </RowGroup>
        </View>
      ))}
    </View>
  );
}
