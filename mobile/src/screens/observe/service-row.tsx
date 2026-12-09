import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { HealthDot, healthLabel, NodeIcon } from "@/components/domain";
import { Icon, Text } from "@/components/ui";
import type { ServiceHealth, ServiceKind } from "@/lib/types";
import { useTheme } from "@/theme";

export interface ServiceRowProps {
  service: ServiceHealth;
  kind: ServiceKind;
  /** this service is the metrics scope */
  selected: boolean;
  onSelect: () => void;
  onOpenLogs: () => void;
}

/**
 * One service of the running system: state on the left, replica and latency
 * figures on the right (ledger style). The row scopes the charts to the
 * service; "Logs" is a separate target that opens its log.
 */
export function ServiceRow({ service, kind, selected, onSelect, onOpenLogs }: ServiceRowProps) {
  const t = useTheme();
  const short = service.readyReplicas < service.desiredReplicas;
  const state = healthLabel(service.state);
  const replicas = `${service.readyReplicas}/${service.desiredReplicas} ready`;
  const latency = service.latencyMs === undefined ? undefined : `${Math.round(service.latencyMs)} ms`;

  return (
    <View style={{ flexDirection: "row", backgroundColor: selected ? t.c.press : "transparent" }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`${service.name}, ${state}, ${replicas}${latency ? `, ${latency}` : ""}`}
        accessibilityHint={selected ? "Shows metrics for all services again" : "Shows metrics for this service"}
        onPress={onSelect}
        style={({ pressed }) => ({
          flex: 1,
          minHeight: 60,
          paddingLeft: t.space.lg,
          paddingVertical: t.space.md,
          flexDirection: "row",
          alignItems: "center",
          gap: t.space.md,
          backgroundColor: pressed ? t.c.press : "transparent",
        })}>
        <NodeIcon kind={kind} size={36} />
        <View style={{ flex: 1, gap: t.space.hair }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {service.name}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
            <HealthDot state={service.state} size={8} />
            <Text variant="secondary" tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
              {state}
            </Text>
          </View>
          {service.note && service.state !== "healthy" ? (
            <Text variant="meta" tone="mute" numberOfLines={2}>
              {service.note}
            </Text>
          ) : null}
        </View>
        <View style={{ alignItems: "flex-end", gap: t.space.hair }}>
          <Text variant="mono" tone={!short ? "ink" : service.readyReplicas === 0 ? "err" : "warn"} tabular>
            {replicas}
          </Text>
          <Text variant="monoSmall" tone="mute" tabular>
            {latency ?? "—"}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Logs for ${service.name}`}
        onPress={onOpenLogs}
        style={({ pressed }) => ({
          minWidth: t.hit,
          paddingLeft: t.space.md,
          paddingRight: t.space.md,
          flexDirection: "row",
          alignItems: "center",
          gap: t.space.hair,
          backgroundColor: pressed ? t.c.press : "transparent",
        })}>
        <Text variant="secondary" tone="signal">
          Logs
        </Text>
        <Icon icon={ChevronRight} tone="signal" size={14} strokeWidth={2} />
      </Pressable>
    </View>
  );
}
