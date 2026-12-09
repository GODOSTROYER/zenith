import { View } from "react-native";

import { Chip, Text, useStatusColors, type StatusTone } from "@/components/ui";
import { rev } from "@/lib/format";
import { useTheme } from "@/theme";

import { textTone } from "./status";

/**
 * A revision, written `r12` in mono — the same everywhere.
 *
 * `sm` (default) is the chip that sits in rows and beside names. `md` is the
 * same tag one step up, for a revision that is the subject of its row. `lg` is
 * the bare heading-size figure, for where the revision *is* the heading (the
 * revisions timeline).
 */
export function RevisionTag({
  number,
  tone = "neutral",
  size = "sm",
}: {
  number: number | undefined;
  /** `signal` for a proposed revision; neutral otherwise */
  tone?: StatusTone;
  size?: "sm" | "md" | "lg";
}) {
  const t = useTheme();
  const { bg } = useStatusColors(tone);
  const label = rev(number);
  const spoken = number === undefined ? "No revision" : `Revision ${number}`;

  if (size === "lg") {
    return (
      <Text variant="heading" tone={tone === "neutral" ? "ink" : textTone(tone)} tabular selectable numberOfLines={1} accessibilityLabel={spoken} style={{ fontFamily: t.font.monoMedium }}>
        {label}
      </Text>
    );
  }
  if (size === "md") {
    return (
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={spoken}
        style={{ alignSelf: "flex-start", justifyContent: "center", height: 26, paddingHorizontal: t.space.sm, borderRadius: t.radius.chip, borderCurve: "continuous", backgroundColor: bg }}>
        <Text variant="mono" tone={textTone(tone)} tabular numberOfLines={1} style={{ fontFamily: t.font.monoMedium }}>
          {label}
        </Text>
      </View>
    );
  }
  return <Chip label={label} mono tone={tone} />;
}
