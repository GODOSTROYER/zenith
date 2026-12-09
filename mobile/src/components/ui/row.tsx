import { ChevronRight } from "lucide-react-native";
import { use, useLayoutEffect, type ReactNode } from "react";
import { Pressable, View, type AccessibilityRole, type AccessibilityState } from "react-native";

import { useTheme } from "@/theme";

import { a11yState } from "./a11y";
import { RowGroupItemContext } from "./row-context";
import { Text } from "./text";
import type { Tone } from "./tone";

export interface RowProps {
  title: string;
  subtitle?: string;
  /** right-aligned value text */
  value?: string;
  /** render `value` in mono (ids, revisions, costs) */
  mono?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  /** show a chevron (defaults to true when `onPress` is set) */
  chevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  /** quiet line under the subtitle while `disabled` — a disabled row says why */
  disabledReason?: string;
  /** tone of `value` (default mute) */
  valueTone?: Tone;
  /** lines before the title truncates (default 1) */
  titleLines?: number;
  /** lines before the subtitle truncates (default 2) */
  subtitleLines?: number;
  /** background highlight while pressed (default true) */
  highlight?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: AccessibilityState;
  testID?: string;
}

/** Ledger row: label left, figure right, hairline between. Highlights on press — rows never scale. */
export function Row({
  title,
  subtitle,
  value,
  mono,
  leading,
  trailing,
  onPress,
  onLongPress,
  chevron,
  destructive,
  disabled,
  disabledReason,
  valueTone = "mute",
  titleLines = 1,
  subtitleLines = 2,
  highlight = true,
  accessibilityLabel,
  accessibilityHint,
  accessibilityRole,
  accessibilityState,
  testID,
}: RowProps) {
  const t = useTheme();
  const group = use(RowGroupItemContext);
  const claim = group?.claim;
  useLayoutEffect(() => claim?.(), [claim]);

  const pressable = !!onPress || !!onLongPress;
  const showChevron = chevron ?? !!onPress;
  const dim = disabled ? 0.45 : 1;

  const content = (
    <>
      {leading ? <View style={{ opacity: dim }}>{leading}</View> : null}
      {/* Everything right of the leading slot. It owns the vertical padding so the hairline can sit on the row's top edge, starting where the text starts. */}
      <View style={{ flex: 1, alignSelf: "stretch", flexDirection: "row", alignItems: "center", gap: t.space.md, paddingVertical: t.space.md }}>
        {group?.separator ? <View style={{ position: "absolute", top: 0, left: 0, right: -t.space.lg, height: 1, backgroundColor: t.c.rule, pointerEvents: "none" }} /> : null}
        <View style={{ flex: 1, gap: t.space.hair, opacity: dim }}>
          <Text variant="bodyStrong" tone={destructive ? "err" : "ink"} numberOfLines={titleLines}>
            {title}
          </Text>
          {subtitle ? (
            <Text variant="secondary" tone="mute" numberOfLines={subtitleLines}>
              {subtitle}
            </Text>
          ) : null}
          {disabled && disabledReason ? (
            <Text variant="meta" tone="faint">
              {disabledReason}
            </Text>
          ) : null}
        </View>
        {value ? (
          // The value keeps its width (up to 60% of the row); the title gives way first.
          <Text variant={mono ? "mono" : "secondary"} tone={valueTone} tabular align="right" numberOfLines={1} selectable={!pressable} style={{ flexShrink: 0, maxWidth: "60%", opacity: dim }}>
            {value}
          </Text>
        ) : null}
        {trailing ? <View style={{ flexShrink: 0, opacity: dim }}>{trailing}</View> : null}
        {showChevron ? <ChevronRight size={16} color={t.c.inkGhost} strokeWidth={2} style={{ marginLeft: -t.space.xs, opacity: dim }} /> : null}
      </View>
    </>
  );

  const frame = { minHeight: 52, paddingHorizontal: t.space.lg, flexDirection: "row", alignItems: "center", gap: t.space.md } as const;

  if (!pressable) {
    // Not a control: a plain view keeps the value selectable and nested controls reachable.
    return (
      <View testID={testID} accessibilityLabel={accessibilityLabel} accessibilityHint={accessibilityHint} accessibilityRole={accessibilityRole} {...(accessibilityState ? a11yState(accessibilityState) : null)} style={frame}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      testID={testID}
      accessibilityRole={accessibilityRole ?? "button"}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={disabled && disabledReason ? disabledReason : accessibilityHint}
      {...a11yState({ ...accessibilityState, disabled: !!disabled })}
      disabled={disabled}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [frame, { backgroundColor: pressed && highlight ? t.c.press : "transparent" }]}>
      {content}
    </Pressable>
  );
}
