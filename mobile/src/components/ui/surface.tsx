import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/theme";

export interface SurfaceProps {
  children: ReactNode;
  /** surface = grouped section · overlay = detached · well = inset */
  level?: "surface" | "overlay" | "well";
  padded?: boolean;
  /** vermilion left rail: marks something proposed / not yet applied */
  proposed?: boolean;
  /** lift with the raised shadow — only for objects detached from the page (floating bars) */
  raised?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/** Width of the proposed rail (the signature: planned, not yet applied). */
const RAIL = 3;

/** Groups rows or marks a detached object. Depth comes from the lightness step and a hairline, not a shadow. */
export function Surface({ children, level = "surface", padded = true, proposed, raised, style, testID }: SurfaceProps) {
  const t = useTheme();
  return (
    <View
      testID={testID}
      style={[
        {
          backgroundColor: t.c[level],
          borderRadius: t.radius.card,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: t.c.rule,
          overflow: "hidden",
        },
        padded && { padding: t.space.lg, gap: t.space.md },
        proposed && { borderLeftWidth: RAIL, borderLeftColor: t.c.signal },
        raised && { boxShadow: t.shadowRaised },
        style,
      ]}>
      {children}
    </View>
  );
}
