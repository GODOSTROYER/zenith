import type { LucideIcon } from "lucide-react-native";
import { View } from "react-native";

import { useTheme } from "@/theme";

import { Button } from "./button";
import { IconTile } from "./icon-tile";
import { Text } from "./text";

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void };
  /** less air — for an empty group inside a surface rather than an empty screen */
  compact?: boolean;
}

/** Nothing here yet: says what would be here and offers the one next step. */
export function EmptyState({ icon: Glyph, title, body, action, compact }: EmptyStateProps) {
  const t = useTheme();
  return (
    <View style={{ alignItems: "center", gap: t.space.lg, paddingVertical: compact ? t.space.xl : t.space.huge, paddingHorizontal: t.space.xl }}>
      {Glyph ? <IconTile icon={Glyph} size={compact ? 40 : 48} /> : null}
      <View style={{ alignItems: "center", gap: t.space.xs, maxWidth: 320 }}>
        <Text variant="heading" align="center" accessibilityRole="header">
          {title}
        </Text>
        {body ? (
          <Text variant="secondary" tone="mute" align="center">
            {body}
          </Text>
        ) : null}
      </View>
      {action ? <Button title={action.label} onPress={action.onPress} variant="secondary" size="sm" /> : null}
    </View>
  );
}
