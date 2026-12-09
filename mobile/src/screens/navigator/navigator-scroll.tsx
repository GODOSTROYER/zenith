import type { ReactNode } from "react";
import { RefreshControl, ScrollView, type ScrollViewProps } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme";

export interface NavigatorScrollProps {
  children: ReactNode;
  refreshing: boolean;
  onRefresh: () => void;
}

/**
 * The tab's scroll container. The composer is a text field in the middle of a
 * scrolling page with its Plan button underneath, so the scroller follows the
 * keyboard's real frame and keeps the whole composer — not just the caret —
 * above it. Otherwise it matches the kit `Screen`: same gutter, gaps and insets.
 */
export function NavigatorScroll({ children, refreshing, onRefresh }: NavigatorScrollProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();

  // From the caret down: the rest of the field, the suggestions, Plan and its note.
  const composerClearance = t.space.huge * 3 + t.space.xxxl;
  // iOS insets the scroll view for the header and tab bar itself; Android is edge to edge.
  const bottomInset = process.env.EXPO_OS === "android" ? insets.bottom : 0;

  const props: ScrollViewProps = {
    contentInsetAdjustmentBehavior: "automatic",
    keyboardShouldPersistTaps: "handled",
    keyboardDismissMode: process.env.EXPO_OS === "ios" ? "interactive" : "on-drag",
    refreshControl: <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={t.c.inkMute} colors={[t.c.nav]} progressBackgroundColor={t.c.overlay} />,
    contentContainerStyle: { paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.xxxl + bottomInset, gap: t.space.xl },
  };

  // The browser moves its own viewport for the on-screen keyboard; nothing to follow there.
  if (process.env.EXPO_OS === "web") return <ScrollView {...props}>{children}</ScrollView>;
  return (
    <KeyboardAwareScrollView {...props} bottomOffset={composerClearance}>
      {children}
    </KeyboardAwareScrollView>
  );
}
