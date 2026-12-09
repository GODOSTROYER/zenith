import type { LucideIcon } from "lucide-react-native";
import { Pressable, View } from "react-native";

import { useTheme } from "@/theme";

import { Text } from "./text";
import { useStatusColors, type StatusTone } from "./tone";

export interface CalloutProps {
  tone?: StatusTone;
  title?: string;
  body: string;
  icon?: LucideIcon;
  /** one quiet text action under the body */
  action?: { label: string; onPress: () => void };
}

/** Inline callout for context that is not an error (simulated data, estimates, preview providers). */
export function Callout({ tone = "info", title, body, icon: Glyph, action }: CalloutProps) {
  const t = useTheme();
  const { fg, bg } = useStatusColors(tone);
  return (
    <View style={{ flexDirection: "row", gap: t.space.md, padding: t.space.lg, borderRadius: t.radius.card, borderCurve: "continuous", backgroundColor: bg }}>
      {Glyph ? (
        // box = the first line's height (title 21 / body 18), so the glyph centres on it
        <View style={{ height: title ? 21 : 18, justifyContent: "center" }}>
          <Glyph size={18} color={fg} strokeWidth={1.8} />
        </View>
      ) : null}
      <View style={{ flex: 1, gap: t.space.hair }}>
        {title ? <Text variant="bodyStrong">{title}</Text> : null}
        <Text variant="secondary" tone="mute">
          {body}
        </Text>
        {action ? (
          <Pressable accessibilityRole="button" accessibilityLabel={action.label} onPress={action.onPress} hitSlop={t.space.md} style={({ pressed }) => ({ alignSelf: "flex-start", paddingTop: t.space.sm, opacity: pressed ? 0.55 : 1 })}>
            <Text variant="secondary" style={{ color: fg, fontFamily: t.font.uiSemi }}>
              {action.label}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
