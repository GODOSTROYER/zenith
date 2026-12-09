import type { ReactNode } from "react";
import { Pressable, View, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/theme";

import { Text } from "./text";

export interface SectionProps {
  /** tracked caps label above the group */
  title?: string;
  /** rendered right after the caps title, untransformed (a RevisionTag, a count chip) */
  titleAccessory?: ReactNode;
  action?: { label: string; onPress: () => void };
  /** quiet explanatory line under the group */
  footnote?: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** A labelled group. Sections separate with space and rules, not boxes. */
export function Section({ title, titleAccessory, action, footnote, children, style }: SectionProps) {
  const t = useTheme();
  const header = !!title || !!titleAccessory || !!action;
  return (
    <View style={[{ gap: t.space.sm }, style]}>
      {header ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: t.space.md, minHeight: 24 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, flexShrink: 1 }}>
            {title ? (
              <Text variant="label" tone="faint" accessibilityRole="header" numberOfLines={1} style={{ flexShrink: 1 }}>
                {title}
              </Text>
            ) : null}
            {titleAccessory}
          </View>
          {action ? (
            <Pressable accessibilityRole="button" accessibilityLabel={action.label} onPress={action.onPress} hitSlop={t.space.md} style={({ pressed }) => ({ opacity: pressed ? 0.55 : 1 })}>
              <Text variant="secondary" tone="signal" style={{ fontFamily: t.font.uiSemi }}>
                {action.label}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {children}
      {footnote ? (
        <Text variant="meta" tone="faint">
          {footnote}
        </Text>
      ) : null}
    </View>
  );
}
