import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { ProviderBadge, TimeAgo } from "@/components/domain";
import { Icon, StatusDot, Text } from "@/components/ui";
import type { CloudConnection, ProviderInfo } from "@/lib/types";
import { useTheme } from "@/theme";

import { connectionStatus } from "./connection-status";

export interface ConnectionRowProps {
  connection: CloudConnection;
  /** undefined when the provider is not in the bootstrap list */
  provider: ProviderInfo | undefined;
  providerName: string;
  onPress: () => void;
}

/**
 * One cloud connection in a `RowGroup`: label and provider on the left, region
 * in mono, status word and last check on the right. Highlights on press like `Row`.
 */
export function ConnectionRow({ connection, provider, providerName, onPress }: ConnectionRowProps) {
  const t = useTheme();
  const status = connectionStatus(connection);
  const lastChecked = connection.lastCheckedAt;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${connection.label}, ${providerName}, ${connection.region}, ${status.label}`}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 52,
        paddingHorizontal: t.space.lg,
        paddingVertical: t.space.md,
        flexDirection: "row",
        alignItems: "center",
        gap: t.space.md,
        backgroundColor: pressed ? t.c.press : "transparent",
      })}>
      <View style={{ flex: 1, gap: t.space.xs }}>
        <Text variant="bodyStrong" numberOfLines={1}>
          {connection.label}
        </Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, flexWrap: "wrap" }}>
          <Text variant="secondary" tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
            {providerName}
          </Text>
          {provider && provider.availability !== "available" ? <ProviderBadge provider={provider.id} availability={provider.availability} /> : null}
        </View>
        <Text variant="monoSmall" tone="faint" numberOfLines={1}>
          {connection.region}
        </Text>
      </View>
      <View style={{ alignItems: "flex-end", gap: t.space.xs }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
          <StatusDot tone={status.tone} pulse={status.pulse} />
          <Text variant="secondary">{status.label}</Text>
        </View>
        {lastChecked ? (
          <TimeAgo iso={lastChecked} />
        ) : (
          <Text variant="meta" tone="faint">
            Not checked yet
          </Text>
        )}
      </View>
      <Icon icon={ChevronRight} tone="ghost" size={16} strokeWidth={2} />
    </Pressable>
  );
}
