import { InstrumentSerif_400Regular } from "@expo-google-fonts/instrument-serif/400Regular";
import { InstrumentSerif_400Regular_Italic } from "@expo-google-fonts/instrument-serif/400Regular_Italic";
import { JetBrainsMono_400Regular } from "@expo-google-fonts/jetbrains-mono/400Regular";
import { JetBrainsMono_500Medium } from "@expo-google-fonts/jetbrains-mono/500Medium";
import { Manrope_400Regular } from "@expo-google-fonts/manrope/400Regular";
import { Manrope_500Medium } from "@expo-google-fonts/manrope/500Medium";
import { Manrope_600SemiBold } from "@expo-google-fonts/manrope/600SemiBold";
import { Manrope_700Bold } from "@expo-google-fonts/manrope/700Bold";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useFonts } from "expo-font";
import { DarkTheme, DefaultTheme, Stack, ThemeProvider as NavigationThemeProvider } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { KeyboardProvider } from "react-native-keyboard-controller";

import { stackOptions } from "@/components/shell/stack-options";
import { ToastProvider } from "@/components/ui";
import { SessionProvider, useSession } from "@/lib/session";
import { ThemeProvider, useTheme } from "@/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});

export default function RootLayout() {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1, refetchOnWindowFocus: true } } }),
  );
  const [fontsLoaded, fontError] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    InstrumentSerif_400Regular,
    InstrumentSerif_400Regular_Italic,
    JetBrainsMono_400Regular,
    JetBrainsMono_500Medium,
  });

  if (!fontsLoaded && !fontError) return null;

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <SessionProvider>
            <KeyboardProvider>
              <ToastProvider>
                <RootStack />
              </ToastProvider>
            </KeyboardProvider>
          </SessionProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </GestureHandlerRootView>
  );
}

function RootStack() {
  const t = useTheme();
  const { ready, session } = useSession();

  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => {});
  }, [ready]);

  if (!ready) return null;

  const base = t.dark ? DarkTheme : DefaultTheme;
  const navigationTheme = {
    ...base,
    colors: { ...base.colors, background: t.c.ground, card: t.c.chrome, text: t.c.ink, border: t.c.rule, primary: t.c.signal, notification: t.c.signal },
  };
  const active = session.mode !== "none";
  /** A sheet that is its own screen: a real UISheetPresentationController on iOS. */
  const sheet = (detents: number[] = [0.6, 1]) =>
    ({ presentation: "formSheet", sheetGrabberVisible: true, sheetAllowedDetents: detents, sheetCornerRadius: t.radius.sheet, contentStyle: { backgroundColor: t.c.overlay }, headerShown: false }) as const;

  return (
    <NavigationThemeProvider value={navigationTheme}>
      <StatusBar style={t.dark ? "light" : "dark"} />
      <Stack screenOptions={stackOptions(t)}>
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="connect" options={{ presentation: "modal", title: "Connect a server" }} />

        <Stack.Protected guard={!active}>
          <Stack.Screen name="welcome" options={{ headerShown: false, animation: "fade" }} />
        </Stack.Protected>

        <Stack.Protected guard={active}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="new-project" options={sheet([0.75, 1])} />
          <Stack.Screen name="search" options={{ presentation: "modal", headerShown: false }} />
          <Stack.Screen name="project/[projectId]/index" />
          <Stack.Screen name="project/[projectId]/system" />
          <Stack.Screen name="project/[projectId]/node/[nodeId]" options={sheet([0.55, 1])} />
          <Stack.Screen name="project/[projectId]/deploy" options={{ presentation: "modal", title: "Review plan" }} />
          <Stack.Screen name="project/[projectId]/deploys" />
          <Stack.Screen name="project/[projectId]/revisions" />
          <Stack.Screen name="project/[projectId]/observe" />
          <Stack.Screen name="project/[projectId]/logs" />
          <Stack.Screen name="project/[projectId]/cost" />
          <Stack.Screen name="project/[projectId]/security" />
          <Stack.Screen name="project/[projectId]/source" />
          <Stack.Screen name="project/[projectId]/activity" />
          <Stack.Screen name="project/[projectId]/settings" />
          <Stack.Screen name="deployment/[deploymentId]" />
          <Stack.Screen name="revision/[revisionId]" />
          <Stack.Screen name="approvals" />
          <Stack.Screen name="approval/[approvalId]" options={sheet([0.7, 1])} />
          <Stack.Screen name="alerts" />
          <Stack.Screen name="navigator-run/[runId]" />
          <Stack.Screen name="workspace" />
          <Stack.Screen name="connections" />
          <Stack.Screen name="connection/[connectionId]" />
          <Stack.Screen name="appearance" />
          <Stack.Screen name="about" />
        </Stack.Protected>
      </Stack>
    </NavigationThemeProvider>
  );
}
