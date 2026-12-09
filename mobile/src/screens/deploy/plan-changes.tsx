import { useState } from "react";
import { View } from "react-native";

import { ChangeRow } from "@/components/domain";
import { Divider, Section, Surface, Text } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import type { ChangeItem, ChangeOp } from "@/lib/types";
import { useTheme } from "@/theme";

const GROUPS: { op: ChangeOp; label: string }[] = [
  { op: "create", label: "Create" },
  { op: "update", label: "Update" },
  { op: "delete", label: "Delete" },
];

const keyOf = (item: ChangeItem) => `${item.op}:${item.nodeType}:${item.nodeId}`;

/** Every proposed change, grouped create / update / delete. A row with field diffs opens on tap. */
export function PlanChanges({ items }: { items: ChangeItem[] }) {
  const t = useTheme();
  const [open, setOpen] = useState<string[]>([]);
  const toggle = (key: string) => {
    haptic.select();
    setOpen((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]));
  };
  const expandable = items.some((item) => item.fields?.length);

  return (
    <Section title={`Changes · ${items.length}`} footnote={expandable ? "Tap a change to read it field by field. Nothing here is applied yet." : "Nothing here is applied yet."}>
      <View style={{ gap: t.space.lg }}>
        {GROUPS.map(({ op, label }) => {
          const group = items.filter((item) => item.op === op);
          if (group.length === 0) return null;
          return (
            <View key={op} style={{ gap: t.space.sm }}>
              <View style={{ flexDirection: "row", alignItems: "baseline", gap: t.space.sm }}>
                <Text variant="secondary" tone="mute">
                  {label}
                </Text>
                <Text variant="monoSmall" tone="faint" tabular>
                  {group.length}
                </Text>
              </View>
              <Surface padded={false}>
                {group.map((item, index) => {
                  const key = keyOf(item);
                  return (
                    <View key={key}>
                      {index > 0 ? <Divider /> : null}
                      <ChangeRow item={item} expanded={open.includes(key)} onPress={item.fields?.length ? () => toggle(key) : undefined} />
                    </View>
                  );
                })}
              </Surface>
            </View>
          );
        })}
      </View>
    </Section>
  );
}
