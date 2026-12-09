import { ChevronDown, ChevronUp } from "lucide-react-native";
import { Pressable, View, type ViewStyle } from "react-native";
import Animated, { FadeIn } from "react-native-reanimated";

import { Icon, Text, type Tone } from "@/components/ui";
import { plural, usd } from "@/lib/format";
import type { ChangeItem, ChangeOp } from "@/lib/types";
import { useTheme } from "@/theme";

import { CostDelta } from "./cost-delta";
import { RiskBadge } from "./risk-badge";

/** Width of the proposed rail — the product signature. */
const RAIL = 3;
/** Column the op glyph sits in, so names line up down a plan. */
const OP_COLUMN = 16;

const OP: Record<ChangeOp, { glyph: string; verb: string; tone: Tone }> = {
  create: { glyph: "+", verb: "Create", tone: "signal" },
  update: { glyph: "~", verb: "Update", tone: "signal" },
  // Removing running infrastructure is the one op that reads as a hazard.
  delete: { glyph: "−", verb: "Delete", tone: "err" },
};

const isSet = (value: unknown) => value !== undefined && value !== null;

/** Field values as they would be written in the manifest; strings without the quotes. */
function show(value: unknown): string {
  if (!isSet(value)) return "—";
  if (typeof value === "string") return value === "" ? '""' : value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value) ?? "—";
  } catch {
    return String(value);
  }
}

/** "replicas: 1 becomes 3" — a field change as a sentence, for screen readers. */
function say(field: NonNullable<ChangeItem["fields"]>[number]): string {
  const before = isSet(field.before);
  const after = isSet(field.after);
  if (before && after) return `${field.field}: ${show(field.before)} becomes ${show(field.after)}`;
  if (after) return `${field.field}: set to ${show(field.after)}`;
  return before ? `${field.field}: ${show(field.before)} removed` : field.field;
}

/** The before → after table of an expanded change. Before is struck and faint; after is ink. */
function FieldTable({ fields }: { fields: NonNullable<ChangeItem["fields"]> }) {
  const t = useTheme();
  return (
    <Animated.View
      entering={FadeIn.duration(t.duration.fast)}
      style={{ marginTop: t.space.xs, padding: t.space.md, gap: t.space.sm, backgroundColor: t.c.well, borderRadius: t.radius.control, borderCurve: "continuous" }}>
      {fields.map((field) => {
        const before = isSet(field.before);
        const after = isSet(field.after);
        return (
          <View key={field.field} style={{ flexDirection: "row", gap: t.space.md }}>
            <Text variant="monoSmall" tone="faint" style={{ width: "36%" }}>
              {field.field}
            </Text>
            <Text variant="monoSmall" selectable style={{ flex: 1 }}>
              {before ? (
                <Text variant="monoSmall" tone="faint" style={{ textDecorationLine: "line-through" }}>
                  {show(field.before)}
                </Text>
              ) : null}
              {before && after ? (
                <Text variant="monoSmall" tone="ghost">
                  {"  →  "}
                </Text>
              ) : null}
              {after ? show(field.after) : before ? null : "—"}
            </Text>
          </View>
        );
      })}
    </Animated.View>
  );
}

/**
 * One line of a plan: op glyph (+ create / ~ update / − delete), node, why it
 * happens, what it costs and — when it is not low — how risky it is. A change
 * that has not been applied carries the vermilion proposed rail on its left.
 * With `fields`, `expanded` reveals the before → after table; `onPress` toggles.
 */
export function ChangeRow({
  item,
  expanded = false,
  onPress,
  rail = true,
}: {
  item: ChangeItem;
  expanded?: boolean;
  onPress?: () => void;
  /** draw the proposed rail (default). Turn off inside a `Surface proposed`, which already carries it. */
  rail?: boolean;
}) {
  const t = useTheme();
  const op = OP[item.op];
  const fields = item.fields ?? [];
  const hasFields = fields.length > 0;
  const costs = Math.abs(item.costDeltaUsd) >= 0.005;
  const risky = item.risk !== "low";
  const discloses = hasFields && !!onPress;

  const spoken = [
    `${op.verb} ${item.nodeName}, ${item.nodeType}.`,
    item.explanation,
    costs ? `Estimated ${item.costDeltaUsd > 0 ? "increase" : "saving"} of ${usd(item.costDeltaUsd)} per month.` : "",
    `${item.risk} risk.`,
    expanded && hasFields ? `${fields.map(say).join(". ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const frame: ViewStyle = {
    flexDirection: "row",
    gap: t.space.sm,
    minHeight: 52,
    paddingVertical: t.space.md,
    paddingRight: t.space.lg,
    // The rail takes its 3px out of the padding so text aligns with ordinary rows.
    paddingLeft: rail ? t.space.lg - RAIL : t.space.lg,
    borderLeftWidth: rail ? RAIL : 0,
    borderLeftColor: t.c.signal,
  };

  const body = (
    <>
      <Text variant="mono" tone={op.tone} align="center" style={{ width: OP_COLUMN, fontFamily: t.font.monoMedium }}>
        {op.glyph}
      </Text>
      <View style={{ flex: 1, gap: t.space.xs }}>
        <View style={{ flexDirection: "row", alignItems: "baseline", gap: t.space.sm }}>
          <Text variant="bodyStrong" numberOfLines={1} style={{ flexShrink: 1 }}>
            {item.nodeName}
          </Text>
          <Text variant="meta" tone="faint" numberOfLines={1} style={{ flexShrink: 0 }}>
            {item.nodeType}
          </Text>
          <View style={{ flex: 1 }} />
          {/* A long name gives way first; the kind and the cost are never clipped. */}
          {costs ? (
            <View style={{ flexShrink: 0 }}>
              <CostDelta usd={item.costDeltaUsd} size="mono" />
            </View>
          ) : null}
        </View>
        <Text variant="secondary" tone="mute">
          {item.explanation}
        </Text>
        {risky || discloses ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, marginTop: t.space.xs }}>
            {risky ? (
              <View>
                <RiskBadge risk={item.risk} />
              </View>
            ) : null}
            <View style={{ flex: 1 }} />
            {discloses ? (
              <>
                <Text variant="meta" tone="faint" tabular>
                  {plural(fields.length, "field")}
                </Text>
                <Icon icon={expanded ? ChevronUp : ChevronDown} tone="faint" size={14} strokeWidth={2} />
              </>
            ) : null}
          </View>
        ) : null}
        {expanded && hasFields ? <FieldTable fields={fields} /> : null}
      </View>
    </>
  );

  if (!onPress) {
    return (
      <View accessible accessibilityLabel={spoken} style={frame}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint={discloses ? (expanded ? "Hides the field changes" : "Shows the field changes") : undefined}
      accessibilityState={discloses ? { expanded } : undefined}
      onPress={onPress}
      style={({ pressed }) => [frame, pressed && { backgroundColor: t.c.press }]}>
      {body}
    </Pressable>
  );
}
