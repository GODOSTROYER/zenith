import { ChevronRight } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { ActorDot, EnvChip } from "@/components/domain";
import { Chip, Icon, Text } from "@/components/ui";
import { clock } from "@/lib/format";
import type { AuditEvent, Environment } from "@/lib/types";
import { useTheme } from "@/theme";

const ACTOR_KIND: Record<AuditEvent["actor"]["type"], string> = { user: "", navigator: "Navigator, ", system: "System, " };

export interface EventRowProps {
  event: AuditEvent;
  /** omitted inside a project's own feed, where every row is that project */
  projectName?: string;
  environment?: Pick<Environment, "name" | "class">;
  /** first / last row of its day: the rail starts and ends at the dot */
  first: boolean;
  last: boolean;
  /** set when the event leads somewhere; the row is plain otherwise */
  onPress?: () => void;
}

/**
 * One audit event on the timeline: who (the dot on the rail), what (the
 * summary), which action, where, when — and how it ended, only when it did not
 * end well.
 */
export function EventRow({ event, projectName, environment, first, last, onPress }: EventRowProps) {
  const t = useTheme();
  const rail = t.space.xl;
  const pad = t.space.md;
  const failed = event.result === "error";
  const denied = event.result === "denied";
  const outcome = failed ? "failed" : denied ? "denied" : "succeeded";

  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={`${ACTOR_KIND[event.actor.type]}${event.actor.name}: ${event.summary}, ${outcome}, ${clock(event.ts)}`}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        gap: t.space.md,
        paddingHorizontal: t.space.gutter,
        backgroundColor: pressed ? t.c.press : "transparent",
      })}>
      {/* the rail: a hairline through the day, broken around each actor dot */}
      <View style={{ width: rail, alignItems: "center" }}>
        <View style={{ width: 1, height: pad, backgroundColor: first ? "transparent" : t.c.rule }} />
        <View style={{ height: t.type.body.lineHeight, justifyContent: "center" }}>
          <ActorDot actor={event.actor} showName={false} />
        </View>
        <View style={{ width: 1, flex: 1, backgroundColor: last ? "transparent" : t.c.rule }} />
      </View>

      <View style={{ flex: 1, gap: t.space.xs, paddingVertical: pad }}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: t.space.md }}>
          <Text variant="body" style={{ flex: 1 }}>
            {event.summary}
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.xs, minHeight: t.type.body.lineHeight }}>
            <Text variant="monoSmall" tone="faint" tabular>
              {clock(event.ts)}
            </Text>
            {onPress ? <Icon icon={ChevronRight} tone="ghost" size={14} strokeWidth={2} /> : null}
          </View>
        </View>

        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: t.space.sm, rowGap: t.space.hair }}>
          <Text variant="secondary" tone="mute">
            {event.actor.name}
          </Text>
          <Text variant="monoSmall" tone="faint">
            {event.actionId}
          </Text>
        </View>

        {projectName || environment ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.sm, paddingTop: t.space.hair }}>
            {projectName ? (
              <Text variant="meta" tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
                {projectName}
              </Text>
            ) : null}
            {environment ? <EnvChip name={environment.name} envClass={environment.class} /> : null}
          </View>
        ) : null}

        {failed ? (
          <View style={{ gap: t.space.xs, paddingTop: t.space.xs }}>
            <Chip label="Failed" tone="err" />
            {event.error ? (
              <Text variant="secondary" tone="err" selectable>
                {event.error}
              </Text>
            ) : null}
          </View>
        ) : null}

        {denied ? (
          <View style={{ gap: t.space.xs, paddingTop: t.space.xs }}>
            <Chip label="Denied" tone="warn" />
            {event.error ? (
              <Text variant="secondary" tone="mute" selectable>
                {event.error}
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}
