import type { ReactNode } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme";

/** Pinned action bar for `Screen.footer`: chrome surface, top rule, real safe-area padding. */
export function FooterBar({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  // With the keyboard up the bar sits on the keyboard, not on the home indicator.
  const keyboardOpen = useKeyboardState((state) => state.isVisible);
  const bottom = keyboardOpen ? t.space.md : Math.max(insets.bottom, t.space.md);
  return (
    <View
      style={[
        { backgroundColor: t.c.chrome, borderTopWidth: 1, borderTopColor: t.c.rule, paddingHorizontal: t.space.gutter, paddingTop: t.space.md, paddingBottom: bottom, gap: t.space.sm },
        style,
      ]}>
      {children}
    </View>
  );
}
