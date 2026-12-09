import { useRouter } from "expo-router";
import { ChevronRight } from "lucide-react-native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { EnvChip, SimulatedChip, TimeAgo } from "@/components/domain";
import { Button, Chip, Icon, Input, Text, useToast } from "@/components/ui";
import type { ZenithError } from "@/lib/client/contract";
import { titleCase } from "@/lib/format";
import { haptic } from "@/lib/haptics";
import { useAcknowledgeAlert, useAlerts } from "@/lib/queries";
import { routes } from "@/lib/routes";
import type { AlertEvent, Environment } from "@/lib/types";
import { ease, useTheme } from "@/theme";

import { severityTone } from "./alert-model";

export interface AlertRowProps {
  event: AlertEvent;
  projectName: string;
  /** undefined when the environment no longer exists */
  environment?: Pick<Environment, "name" | "class">;
  /** why this caller cannot acknowledge, when they cannot (viewers) */
  blockedReason?: string;
}

/**
 * One alert event. It sits on the ground between hairlines — no card, no
 * coloured frame: only the severity chip carries tone, and only a high
 * severity borrows the error colour. Firing events can be acknowledged here.
 */
export function AlertRow({ event, projectName, environment, blockedReason }: AlertRowProps) {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const acknowledge = useAcknowledgeAlert(event.projectId);
  // Same cached query the list reads; here only to know when the feed has caught up.
  const feed = useAlerts(event.projectId);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState("");

  const resolved = !!event.resolvedAt;
  const firing = !resolved && !event.acknowledgedAt;
  // Stays busy after success while the refreshed feed moves this event to "Acknowledged".
  const busy = acknowledge.isPending || (acknowledge.isSuccess && feed.isFetching);
  const fix = (acknowledge.error as ZenithError | null)?.fix;

  const submit = () => {
    haptic.tap();
    acknowledge
      .mutateAsync({ eventId: event.id, note: note.trim() || undefined })
      .then(() => toast.show({ title: "Alert acknowledged", body: event.summary, tone: "ok" }))
      .catch((error: Error) => toast.show({ title: "Couldn't acknowledge the alert", body: error.message, tone: "err" }));
  };

  return (
    <View style={{ paddingHorizontal: t.space.gutter, paddingVertical: t.space.lg, gap: t.space.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
        {/* a closed alert keeps its severity in words, not in colour */}
        <Chip label={`${titleCase(event.severity)} severity`} tone={resolved ? "neutral" : severityTone(event.severity)} outline={resolved} />
        {event.simulated ? <SimulatedChip /> : null}
        <View style={{ flex: 1 }} />
        <Text variant="meta" tone="faint">
          Fired
        </Text>
        <TimeAgo iso={event.firedAt} />
      </View>

      <View style={{ gap: t.space.xs }}>
        <Text variant="bodyStrong">{event.summary}</Text>
        {event.detail ? (
          <Text variant="secondary" tone="mute" selectable>
            {event.detail}
          </Text>
        ) : null}
      </View>

      <Pressable
        accessibilityRole="link"
        accessibilityLabel={`Observe ${projectName}${environment ? `, ${environment.name}` : ""}`}
        onPress={() => router.push(routes.observe(event.projectId, environment ? event.environmentId : undefined))}
        style={({ pressed }) => ({
          minHeight: t.hit,
          flexDirection: "row",
          alignItems: "center",
          gap: t.space.sm,
          marginHorizontal: -t.space.sm,
          paddingHorizontal: t.space.sm,
          borderRadius: t.radius.control,
          borderCurve: "continuous",
          backgroundColor: pressed ? t.c.press : "transparent",
        })}>
        <Text variant="secondary" tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
          {projectName}
        </Text>
        {environment ? <EnvChip name={environment.name} envClass={environment.class} /> : null}
        <View style={{ flex: 1 }} />
        <Text variant="meta" tone="faint">
          Observe
        </Text>
        <Icon icon={ChevronRight} tone="ghost" size={16} strokeWidth={2} />
      </Pressable>

      {event.acknowledgedAt ? (
        <View style={{ gap: t.space.hair }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.xs }}>
            <Text variant="meta" tone="mute">
              {event.acknowledgedBy ? `Acknowledged by ${event.acknowledgedBy.name}` : "Acknowledged"}
            </Text>
            <TimeAgo iso={event.acknowledgedAt} />
          </View>
          {event.acknowledgedNote ? (
            <Text variant="secondary" tone="mute" selectable>
              {`“${event.acknowledgedNote}”`}
            </Text>
          ) : null}
        </View>
      ) : null}

      {resolved ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: t.space.xs }}>
          <Text variant="meta" tone="mute">
            {event.resolvedReason ? `Resolved · ${event.resolvedReason}` : "Resolved"}
          </Text>
          <TimeAgo iso={event.resolvedAt} />
        </View>
      ) : null}

      {firing ? (
        <View style={{ gap: t.space.sm, paddingTop: t.space.xs }}>
          {noteOpen ? (
            <Animated.View entering={FadeIn.duration(t.duration.fast).easing(ease.out)}>
              <Input
                value={note}
                onChangeText={setNote}
                placeholder="Note for the team (optional)"
                accessibilityLabel="Acknowledgement note"
                editable={!busy}
                maxLength={280}
                returnKeyType="done"
                autoFocus
              />
            </Animated.View>
          ) : null}
          <View style={{ flexDirection: "row", alignItems: "flex-start", gap: t.space.sm }}>
            <Button title="Acknowledge" variant="secondary" onPress={submit} loading={busy} disabled={!!blockedReason} disabledReason={blockedReason} />
            {blockedReason ? null : (
              <Button
                title={noteOpen ? "Remove note" : "Add a note"}
                variant="ghost"
                disabled={busy}
                onPress={() => {
                  setNoteOpen(!noteOpen);
                  setNote("");
                }}
              />
            )}
          </View>
          {acknowledge.error ? (
            <Text variant="meta" tone="err" selectable>
              {fix ? `${acknowledge.error.message} ${fix}` : acknowledge.error.message}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
