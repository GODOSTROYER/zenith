import { Lock } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";

import { Chip, ErrorNote, Icon, Section, Text } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { useSetAutonomy } from "@/lib/queries";
import { AUTONOMY_LEVELS, type AutonomyLevel } from "@/lib/types";
import { useTheme } from "@/theme";

import { confirm } from "./confirm";
import { AUTONOMY_HANDOVER, AUTONOMY_MEANING, autonomyIndex, autonomyLabel, type ViewerRole } from "./run-model";

export interface AutonomyDialProps {
  level: AutonomyLevel;
  /** the caller's role; moving the dial is admin-only */
  role: ViewerRole;
  /** whose setting this is — it is workspace-wide, not per-project */
  workspaceName: string;
  /** the shell payload that carries `level` is being re-read */
  syncing: boolean;
}

/**
 * The autonomy dial: five notches, lit up to the current one. The line under
 * it is the rule the executor enforces at that notch.
 */
export function AutonomyDial({ level, role, workspaceName, syncing }: AutonomyDialProps) {
  const t = useTheme();
  const setAutonomy = useSetAutonomy();
  const [requested, setRequested] = useState<AutonomyLevel>();

  // Hold the requested notch while it saves and while the stored level is re-read,
  // then show whatever the server recorded — the new level, or the old one if it refused.
  const saving = setAutonomy.isPending;
  useEffect(() => {
    if (requested !== undefined && !saving && !syncing) setRequested(undefined);
  }, [requested, saving, syncing]);

  const shown = requested ?? level;
  const shownIndex = autonomyIndex(shown);
  const denied = role !== null && role !== "admin" ? `Only a workspace admin can move the autonomy dial, and you are ${role} in ${workspaceName}. Ask an admin to change it.` : undefined;
  const locked = Boolean(denied) || requested !== undefined;

  const commit = (next: AutonomyLevel) => {
    haptic.select();
    setRequested(next);
    setAutonomy.mutate(next);
  };

  const change = (next: AutonomyLevel) => {
    if (next === shown) return;
    const handover = AUTONOMY_HANDOVER[next];
    if (handover && autonomyIndex(next) > autonomyIndex(level)) {
      confirm({
        title: `Raise autonomy to ${autonomyLabel(next)}?`,
        message: `${handover} This applies to every project in ${workspaceName}. Every step is still audited.`,
        confirmLabel: `Raise to ${autonomyLabel(next)}`,
        cancelLabel: `Keep ${autonomyLabel(level)}`,
        onConfirm: () => commit(next),
      });
      return;
    }
    commit(next);
  };

  return (
    <Section
      title="Autonomy"
      footnote={`A workspace setting on ${workspaceName}: changing it changes the Navigator's autonomy in every project, not just this one.`}>
      <View style={{ gap: t.space.xs }}>
        <View
          accessibilityRole="radiogroup"
          accessibilityLabel="Navigator autonomy level"
          style={{
            flexDirection: "row",
            gap: t.space.hair,
            padding: t.space.hair,
            borderRadius: t.radius.control,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: t.c.controlRule,
            backgroundColor: t.c.well,
          }}>
          {AUTONOMY_LEVELS.map((option, index) => {
            const selected = option === shown;
            const reached = index < shownIndex;
            return (
              <Pressable
                key={option}
                accessibilityRole="radio"
                accessibilityLabel={`Level ${index + 1} of 5, ${autonomyLabel(option)}. ${AUTONOMY_MEANING[option]}`}
                accessibilityState={{ selected, disabled: locked && !selected }}
                accessibilityHint={denied}
                disabled={locked}
                onPress={() => change(option)}
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: t.hit,
                  alignItems: "center",
                  justifyContent: "center",
                  // concentric with the track: outer = inner + padding
                  borderRadius: t.radius.control - t.space.hair,
                  borderCurve: "continuous",
                  backgroundColor: selected ? t.c.nav : reached ? t.c.navDim : pressed ? t.c.press : "transparent",
                  opacity: denied && !selected && !reached ? 0.6 : 1,
                })}>
                <Text variant="mono" tabular tone={reached ? "nav" : "faint"} style={selected ? { color: t.c.onNav, fontFamily: t.font.monoMedium } : undefined}>
                  {index + 1}
                </Text>
              </Pressable>
            );
          })}
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
          <Text variant="meta" tone="faint">
            {autonomyLabel(AUTONOMY_LEVELS[0])}
          </Text>
          <Text variant="meta" tone="faint">
            {autonomyLabel(AUTONOMY_LEVELS[AUTONOMY_LEVELS.length - 1])}
          </Text>
        </View>
      </View>

      <View accessibilityLiveRegion="polite" style={{ gap: t.space.xs, paddingTop: t.space.xs }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
          <Text variant="heading">{autonomyLabel(shown)}</Text>
          <Chip label={`L${shownIndex + 1}`} tone="nav" mono />
          {requested !== undefined ? (
            <Text variant="meta" tone="faint">
              Saving…
            </Text>
          ) : null}
        </View>
        <Text variant="secondary" tone="mute">
          {AUTONOMY_MEANING[shown]}
        </Text>
        <Text variant="meta" tone="faint">
          {"Every step is audited whatever the level, and deployments still obey each environment's approval policy."}
        </Text>
      </View>

      {denied ? (
        <View style={{ flexDirection: "row", gap: t.space.sm, alignItems: "flex-start" }}>
          <View style={{ paddingTop: t.space.hair }}>
            <Icon icon={Lock} tone="faint" size={14} />
          </View>
          <Text variant="meta" tone="faint" style={{ flex: 1 }}>
            {denied}
          </Text>
        </View>
      ) : null}

      {setAutonomy.error ? <ErrorNote error={setAutonomy.error} title="Autonomy was not changed" onRetry={setAutonomy.variables ? () => commit(setAutonomy.variables!) : undefined} /> : null}
    </Section>
  );
}
