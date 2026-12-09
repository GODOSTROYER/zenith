import { ChevronRight } from "lucide-react-native";
import type { ReactNode } from "react";
import { Pressable, View, type ViewStyle } from "react-native";

import { Icon } from "@/components/ui";
import { useTheme } from "@/theme";

/** Width of the proposed rail — the same 3px `Surface proposed` and `ChangeRow` draw. */
const RAIL = 3;

interface LedgerRowProps {
  children: ReactNode;
  /** what a screen reader says for the whole row */
  label: string;
  hint?: string;
  /** rows with a destination highlight on press and carry a chevron */
  onPress?: () => void;
  /** the row sits inside a `Surface` (16 inset) instead of on the ground (gutter inset) */
  inset?: boolean;
  /** vermilion left rail: this row is a proposed change waiting on a decision. Inset rows only. */
  proposed?: boolean;
}

/** One line of a ledger: custom content, 52 min height, highlights instead of scaling. */
export function LedgerRow({ children, label, hint, onPress, inset, proposed }: LedgerRowProps) {
  const t = useTheme();
  const side = inset ? t.space.lg : t.space.gutter;
  const layout: ViewStyle = {
    minHeight: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: t.space.md,
    paddingVertical: t.space.md,
    paddingRight: side,
    // Inset rows all reserve the rail's width, so text aligns whether or not a row is proposed.
    paddingLeft: inset ? side - RAIL : side,
    borderLeftWidth: inset ? RAIL : 0,
    borderLeftColor: proposed ? t.c.signal : "transparent",
  };

  if (!onPress)
    return (
      <View accessible accessibilityLabel={label} style={layout}>
        {children}
      </View>
    );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      onPress={onPress}
      style={({ pressed }) => [layout, { backgroundColor: pressed ? t.c.press : "transparent" }]}>
      {children}
      <Icon icon={ChevronRight} tone="ghost" size={16} strokeWidth={2} />
    </Pressable>
  );
}
