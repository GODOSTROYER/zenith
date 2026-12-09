import type { ReactNode } from "react";
import { View } from "react-native";

import { useTheme } from "@/theme";

import { Button } from "./button";
import { Text } from "./text";

export interface SheetHeaderProps {
  title: string;
  subtitle?: string;
  onClose?: () => void;
  /** label of the close action (default "Done") */
  closeLabel?: string;
  /** rendered before the close action (a status chip, a secondary action) */
  trailing?: ReactNode;
}

/** Title block at the top of a sheet route (sheets hide the navigation header). */
export function SheetHeader({ title, subtitle, onClose, closeLabel = "Done", trailing }: SheetHeaderProps) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: t.space.md, paddingHorizontal: t.space.gutter, paddingTop: t.space.xl, paddingBottom: t.space.md }}>
      <View style={{ flex: 1, gap: t.space.hair }}>
        <Text variant="section" accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? (
          <Text variant="secondary" tone="mute">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing}
      {/* optical: the ghost label, not its 12pt padding, lines up with the gutter and the title's first line */}
      {onClose ? <Button title={closeLabel} variant="ghost" size="sm" haptic="none" onPress={onClose} style={{ marginRight: -t.space.md, marginTop: -t.space.xs }} /> : null}
    </View>
  );
}
