import { KeyRound } from "lucide-react-native";
import { View } from "react-native";

import { TimeAgo } from "@/components/domain";
import { Icon, Text } from "@/components/ui";
import type { SecretRef } from "@/lib/types";
import { useTheme } from "@/theme";

import { listNames } from "./findings";

/** One secret by name: who reads it and when its value was last set. The value itself is never on the phone. */
export function SecretRow({ secret, usedBy }: { secret: SecretRef; usedBy: string[] }) {
  const t = useTheme();
  const users = usedBy.length > 0 ? `Used by ${listNames(usedBy)}` : "Not used by any service";
  return (
    <View accessible accessibilityLabel={`Secret ${secret.name}. ${users}.`} style={{ minHeight: 52, paddingHorizontal: t.space.lg, paddingVertical: t.space.md, flexDirection: "row", alignItems: "center", gap: t.space.md }}>
      <Icon icon={KeyRound} tone="faint" size={18} />
      <View style={{ flex: 1, gap: t.space.hair }}>
        <Text variant="mono" selectable numberOfLines={1}>
          {secret.name}
        </Text>
        <Text variant="secondary" tone={usedBy.length > 0 ? "mute" : "faint"} numberOfLines={2}>
          {users}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end" }}>
        <Text variant="meta" tone="faint">
          Updated
        </Text>
        <TimeAgo iso={secret.updatedAt} />
      </View>
    </View>
  );
}
