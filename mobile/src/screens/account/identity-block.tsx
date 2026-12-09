import { View } from "react-native";

import { RoleChip } from "@/components/domain";
import { Avatar, Skeleton, Text } from "@/components/ui";
import type { Role, SessionUser } from "@/lib/types";
import { useTheme } from "@/theme";

export interface IdentityBlockProps {
  /** null when the data source has no accounts (demo, or a server in local mode) */
  user: SessionUser | null;
  demo: boolean;
  role: Role | null;
  workspaceName: string;
}

/** Who you are here: the focal element of the You tab. */
export function IdentityBlock({ user, demo, role, workspaceName }: IdentityBlockProps) {
  const t = useTheme();
  const name = user?.name ?? (demo ? "Demo operator" : "Local operator");
  const detail = user?.email ?? (demo ? "No account. Sample data on this device." : "This server runs without accounts.");
  return (
    <View style={{ gap: t.space.md }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.lg }}>
        <Avatar name={name} size={56} />
        <View style={{ flex: 1, gap: t.space.hair }}>
          <Text variant="section" numberOfLines={1}>
            {name}
          </Text>
          <Text variant="secondary" tone="mute" numberOfLines={2} selectable={!!user}>
            {detail}
          </Text>
        </View>
      </View>
      {role ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
          <RoleChip role={role} />
          <Text variant="secondary" tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
            {`in ${workspaceName}`}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

export function IdentityBlockSkeleton() {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.lg }}>
      <Skeleton width={56} height={56} radius={t.radius.pill} />
      <View style={{ flex: 1, gap: t.space.sm }}>
        <Skeleton width="50%" height={20} />
        <Skeleton width="70%" height={12} />
      </View>
    </View>
  );
}
