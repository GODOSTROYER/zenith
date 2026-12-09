import { Pressable, View } from "react-native";

import { Chip, Text } from "@/components/ui";
import { usd } from "@/lib/format";
import { useTheme } from "@/theme";

/** The radio mark: a ring the height of the title's first line, with a dot when chosen. */
const RADIO = 20;
const RADIO_DOT = 8;
/** The proposed rail, as everywhere a planned-but-not-applied thing is marked. */
const RAIL = 3;

export interface StartingPointRowProps {
  title: string;
  summary: string;
  /** "3 services · 2 resources" */
  counts: string;
  /** always shown as an estimate */
  estMonthlyUsd: number;
  tags?: string[];
  selected: boolean;
  disabled?: boolean;
  /** the first row of the group has no rule above it; the group draws its own */
  first?: boolean;
  onPress: () => void;
}

/**
 * One way to start a project (a blueprint, or blank), as a radio row. The
 * selected row carries the vermilion rail: it is what would be created, a
 * proposed thing that does not exist yet.
 */
export function StartingPointRow({ title, summary, counts, estMonthlyUsd, tags = [], selected, disabled, first, onPress }: StartingPointRowProps) {
  const t = useTheme();
  const cost = usd(estMonthlyUsd);
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={`${title}. ${summary} ${counts}. Estimated ${cost} a month.`}
      accessibilityState={{ selected, checked: selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({ backgroundColor: selected ? t.c.signalDim : pressed ? t.c.press : "transparent", opacity: disabled ? 0.5 : 1 })}>
      {/* The rail keeps its width when unselected so nothing shifts on selection. */}
      <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: RAIL, backgroundColor: selected ? t.c.signal : "transparent" }} />
      <View style={{ marginHorizontal: t.space.gutter, paddingVertical: t.space.lg, flexDirection: "row", gap: t.space.md, borderTopWidth: first ? 0 : 1, borderTopColor: selected ? "transparent" : t.c.rule }}>
        <View
          style={{
            width: RADIO,
            height: RADIO,
            borderRadius: t.radius.pill,
            borderWidth: selected ? 2 : 1,
            borderColor: selected ? t.c.signal : t.c.controlRule,
            alignItems: "center",
            justifyContent: "center",
          }}>
          {selected ? <View style={{ width: RADIO_DOT, height: RADIO_DOT, borderRadius: t.radius.pill, backgroundColor: t.c.signal }} /> : null}
        </View>

        <View style={{ flex: 1, gap: t.space.sm }}>
          <View style={{ gap: t.space.hair }}>
            <View style={{ flexDirection: "row", alignItems: "baseline", gap: t.space.md }}>
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {title}
              </Text>
              <Text variant="mono" tabular>
                {cost}
                <Text variant="monoSmall" tone="faint">
                  /mo est.
                </Text>
              </Text>
            </View>
            <Text variant="secondary" tone="mute">
              {summary}
            </Text>
          </View>
          <Text variant="meta" tone="faint" tabular>
            {counts}
          </Text>
          {tags.length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: t.space.xs }}>
              {tags.map((tag) => (
                <Chip key={tag} label={tag} />
              ))}
            </View>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}
