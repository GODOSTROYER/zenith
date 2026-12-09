import { View } from "react-native";

import { Divider, Surface, Text } from "@/components/ui";
import { useTheme } from "@/theme";

function Group({ label, items, empty, flag, flagged }: { label: string; items: string[]; empty: string; flag?: string; flagged?: (item: string) => boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space.sm, padding: t.space.lg }}>
      <Text variant="label" tone="faint">
        {items.length > 0 ? `${label} · ${items.length}` : label}
      </Text>
      {items.length === 0 ? (
        <Text variant="secondary" tone="mute">
          {empty}
        </Text>
      ) : (
        items.map((item) => (
          <View key={item} style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: t.space.md }}>
            <Text variant="mono" selectable style={{ flex: 1 }}>
              {item}
            </Text>
            {flag && flagged?.(item) ? (
              <Text variant="meta" tone="warn">
                {flag}
              </Text>
            ) : null}
          </View>
        ))
      )}
    </View>
  );
}

/**
 * What the connection declared it needs against what the last preflight found
 * granted. Entries are shown verbatim in mono; a declared entry that was not
 * granted is flagged, never hidden.
 */
export function PermissionList({ declared, granted }: { declared: string[] | undefined; granted: string[] }) {
  const grantedSet = new Set(granted);
  return (
    <Surface padded={false}>
      <Group
        label="Declared"
        items={declared ?? []}
        empty={declared ? "This connection declares no permissions." : "No declaration was recorded for this connection."}
        flag="Not granted"
        flagged={(item) => !grantedSet.has(item)}
      />
      <Divider />
      <Group label="Granted" items={granted} empty="Nothing was granted in the last snapshot." />
    </Surface>
  );
}
