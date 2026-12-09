import { View } from "react-native";

import { RoleChip } from "@/components/domain";
import { Divider, Text } from "@/components/ui";
import type { Role } from "@/lib/types";
import { useTheme } from "@/theme";

/** Mirrors the web's access table (docs/workspace-sharing.md). Highest role first. */
const ROLES: { role: Role; can: string }[] = [
  { role: "admin", can: "Everything an editor can do, plus workspace settings, cloud connections, and inviting or managing viewers and editors. Only the owner grants admin access." },
  { role: "editor", can: "Edit projects and deploy, subject to each environment's policies." },
  { role: "viewer", can: "Read projects and preview plans. Cannot change or deploy anything." },
];

/** The three workspace roles, in plain words. Sits on the ground: reference, not a control. */
export function RoleGuide({ yours }: { yours: Role | null }) {
  const t = useTheme();
  return (
    <View>
      {ROLES.map((entry, index) => (
        <View key={entry.role}>
          {index > 0 ? <Divider /> : null}
          <View style={{ gap: t.space.sm, paddingVertical: t.space.md }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
              <RoleChip role={entry.role} />
              {entry.role === yours ? (
                <Text variant="meta" tone="faint">
                  Your role
                </Text>
              ) : null}
            </View>
            <Text variant="secondary" tone="mute">
              {entry.can}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
}
