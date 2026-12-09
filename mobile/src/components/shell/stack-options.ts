import type { NativeStackNavigationOptions } from "expo-router";

import type { Theme } from "@/theme";

/**
 * Header chrome shared by every Stack. Titles come from the navigation header
 * (`<Stack.Screen options={{ title }} />` inside the screen), never from a
 * custom text element on the page.
 */
export function stackOptions(t: Theme, opts: { largeTitle?: boolean } = {}): NativeStackNavigationOptions {
  return {
    headerStyle: { backgroundColor: t.c.ground },
    headerTintColor: t.c.ink,
    headerTitleStyle: { fontFamily: t.font.uiSemi, fontSize: 17, color: t.c.ink },
    headerLargeTitleEnabled: !!opts.largeTitle,
    headerLargeTitleStyle: { fontFamily: t.font.serif, color: t.c.ink },
    headerLargeStyle: { backgroundColor: t.c.ground },
    headerShadowVisible: false,
    headerLargeTitleShadowVisible: false,
    headerBackButtonDisplayMode: "minimal",
    contentStyle: { backgroundColor: t.c.ground },
  };
}
