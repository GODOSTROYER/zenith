import { useState } from "react";
import { Pressable, View } from "react-native";

import { ChangeRow, CostDelta, RevisionTag } from "@/components/domain";
import { Callout, Divider, Section, Surface, Text } from "@/components/ui";
import { plural, rev, usd } from "@/lib/format";
import type { Changeset, Revision } from "@/lib/types";
import { useTheme } from "@/theme";

import { LedgerRow } from "./ledger-row";

export interface RevisionChangesProps {
  /** diff against `previous` */
  changeset: Changeset;
  previous: Revision | undefined;
  onOpenPrevious: (revisionId: string) => void;
}

/** What this revision changed relative to the one before it, with the cost it implied. */
export function RevisionChanges({ changeset, previous, onOpenPrevious }: RevisionChangesProps) {
  const t = useTheme();
  const [expanded, setExpanded] = useState<string | null>(null);

  if (!previous)
    return (
      <Section title="Changes">
        <Text variant="bodyStrong">First revision</Text>
        <Text variant="secondary" tone="mute">
          There is nothing earlier to compare against. Everything in the manifest below was introduced here.
        </Text>
      </Section>
    );

  return (
    <Section>
      {/* Not `Section title`: its caps label would turn r11 into R11. */}
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, minHeight: t.space.xl }}>
        <Text variant="label" tone="faint">
          Changes from
        </Text>
        <RevisionTag number={previous.number} />
        <View style={{ flex: 1 }} />
        <Pressable accessibilityRole="button" accessibilityLabel={`Open revision ${previous.number}`} hitSlop={t.space.md} onPress={() => onOpenPrevious(previous.id)}>
          <Text variant="secondary" tone="signal">{`Open ${rev(previous.number)}`}</Text>
        </Pressable>
      </View>

      {changeset.items.length === 0 ? (
        <Text variant="secondary" tone="mute">{`The manifest is identical to ${rev(previous.number)}.`}</Text>
      ) : (
        <>
          <Surface padded={false}>
            {changeset.items.map((item, index) => {
              const key = `${item.nodeType}:${item.nodeId}:${item.op}:${index}`;
              return (
                <View key={key}>
                  {index > 0 ? <Divider /> : null}
                  <ChangeRow item={item} expanded={expanded === key} onPress={() => setExpanded(expanded === key ? null : key)} />
                </View>
              );
            })}
          </Surface>

          <View>
            <LedgerRow label={plural(changeset.items.length, "change")} detail="cost estimate" first>
              <CostDelta usd={changeset.totalCostDeltaUsd} size="mono" />
            </LedgerRow>
            <LedgerRow label="Projected monthly" detail="estimate">
              <Text variant="mono" tabular selectable>{`${usd(changeset.projectedMonthlyUsd)}/mo`}</Text>
            </LedgerRow>
          </View>
        </>
      )}

      {changeset.warnings.map((warning) => (
        <Callout key={warning} tone="warn" body={warning} />
      ))}
    </Section>
  );
}
