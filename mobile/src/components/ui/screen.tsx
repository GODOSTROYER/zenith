import { useState, type ReactNode } from "react";
import { ScrollView, View, type LayoutChangeEvent, type ScrollViewProps, type StyleProp, type ViewStyle } from "react-native";
import { KeyboardAwareScrollView, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "@/theme";

import { ListRefreshControl } from "./list-refresh-control";
import { usePullRefresh } from "./use-pull-refresh";

export interface ScreenProps {
  children: ReactNode;
  /** false for screens whose root is a list or a full-bleed canvas */
  scroll?: boolean;
  /** apply the screen gutter and section gap (default true) */
  padded?: boolean;
  /** the query's `isRefetching`; the spinner only shows for a pull the user started, never for a background poll */
  refreshing?: boolean;
  onRefresh?: () => void;
  /** pinned below the scroll area, above the home indicator (primary actions) */
  footer?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
  /** keep the focused input and the footer above the keyboard (default true; native only) */
  keyboardAware?: boolean;
  testID?: string;
}

const NATIVE = process.env.EXPO_OS !== "web";

/** Page ground + safe-area-aware scroll container. Make it the first component of a route. */
export function Screen({ children, scroll = true, padded = true, refreshing, onRefresh, footer, contentStyle, style, keyboardAware = true, testID }: ScreenProps) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [footerHeight, setFooterHeight] = useState(0);
  const pull = usePullRefresh(onRefresh ?? noop, refreshing);

  // iOS insets the scroll view for the header, tab bar and home indicator by itself
  // (`contentInsetAdjustmentBehavior`). Android is edge to edge, so the gesture bar is added here.
  const bottomInset = process.env.EXPO_OS === "android" && !footer ? insets.bottom : 0;
  const content: StyleProp<ViewStyle> = [padded && { paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.xxxl + bottomInset, gap: t.space.xl }, contentStyle];

  const aware = keyboardAware && NATIVE;
  const scrollProps: ScrollViewProps = {
    contentInsetAdjustmentBehavior: "automatic",
    keyboardShouldPersistTaps: "handled",
    keyboardDismissMode: process.env.EXPO_OS === "ios" ? "interactive" : "on-drag",
    contentContainerStyle: content,
    refreshControl: onRefresh ? <ListRefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} /> : undefined,
    testID,
  };

  const onFooterLayout = (event: LayoutChangeEvent) => setFooterHeight(Math.round(event.nativeEvent.layout.height));

  return (
    <View style={[{ flex: 1, backgroundColor: t.c.ground }, style]}>
      {scroll ? (
        aware ? (
          // Scrolls the focused input clear of the keyboard and of the pinned footer.
          <KeyboardAwareScrollView {...scrollProps} bottomOffset={footerHeight + t.space.xl}>
            {children}
          </KeyboardAwareScrollView>
        ) : (
          <ScrollView {...scrollProps}>{children}</ScrollView>
        )
      ) : (
        <View style={[{ flex: 1 }, content]}>{children}</View>
      )}
      {footer ? (
        aware ? (
          // Rides the keyboard's real frame on the UI thread; a primary action never sits under it.
          <KeyboardStickyView onLayout={onFooterLayout}>{footer}</KeyboardStickyView>
        ) : (
          <View onLayout={onFooterLayout}>{footer}</View>
        )
      ) : null}
    </View>
  );
}

function noop() {}
