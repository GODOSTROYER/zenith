import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SkyBackdrop, Wordmark } from "@/components/brand";
import { Button, Text } from "@/components/ui";
import { routes } from "@/lib/routes";
import { useSession } from "@/lib/session";
import { useTheme } from "@/theme";

import { ProductTruths } from "./product-truths";
import { Rise } from "./rise";
import { SkyButton } from "./sky-button";
import { withAlpha } from "./with-alpha";

/** The column the words and actions keep to on a tablet or a wide window; the sky stays full-bleed. */
const MAX_WIDTH = 520;
/** Width of the lockup (symbol, gap, lettering) per unit of `Wordmark` size, with a little slack. */
const LOCKUP_RATIO = 5.3;
/** Below this the screen is short (a small phone): the type and the actions step down one size. */
const COMPACT_HEIGHT = 720;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * First run. Focal point: the Zenith lettering in the night sky. Everything
 * else is one tier down — the tagline, one product truth at a time, and two
 * ways in. Nothing here claims more than the product does.
 *
 * The scene is composed around the words: the horizon is placed so the summit
 * and its beacon rise in the gap under the tagline, and the land below it
 * darkens toward the bottom edge so the actions sit on night, not on the glow.
 */
export function WelcomeScreen() {
  const t = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { startDemo } = useSession();

  const compact = height < COMPACT_HEIGHT;
  const column = Math.min(width, MAX_WIDTH);
  const markSize = clamp(Math.floor((column - t.space.gutter * 2) / LOCKUP_RATIO), 40, compact ? 56 : 72);
  const sideLeft = insets.left + t.space.gutter;
  const sideRight = insets.right + t.space.gutter;

  // Measured once laid out; the estimates only cover the first frame, while everything is still transparent.
  const [heroMeasured, setHeroMeasured] = useState(0);
  const [groundMeasured, setGroundMeasured] = useState(0);
  const hero = heroMeasured || markSize + (compact ? 118 : 146);
  const ground = groundMeasured || (compact ? 288 : 304) + insets.bottom;

  // Where the horizon goes. In the brand sky the far ridge's summit stands up to about half the land's
  // depth above the horizon, and its ray a tenth of the screen above that; that much room is kept clear
  // under the tagline. With room to spare, the words settle in the middle of the open sky.
  const heroTop = insets.top + (compact ? t.space.lg : t.space.xl);
  const groundTop = height - ground;
  const land = Math.min(ground + t.space.lg, width * 0.5);
  const beaconRoom = land * 0.5 + Math.min(height * 0.1, 92) + t.space.lg;
  const heroDrop = Math.max(0, (groundTop - t.space.lg - beaconRoom - heroTop - hero) / 2);
  const horizonY = Math.max(groundTop - t.space.lg, heroTop + heroDrop + hero + beaconRoom);
  const horizon = clamp(horizonY / height, 0.4, 0.9);

  const exploreDemo = () => {
    startDemo();
    router.replace(routes.overview());
  };

  return (
    <SkyBackdrop variant="full" horizon={horizon} style={{ flex: 1 }}>
      <StatusBar style="light" />
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        bounces={false}
        overScrollMode="never"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ flexGrow: 1 }}>
        <View style={{ flexGrow: 1, alignItems: "center", paddingTop: heroTop + heroDrop, paddingLeft: sideLeft, paddingRight: sideRight, paddingBottom: t.space.xl }}>
          <View
            onLayout={(event) => setHeroMeasured(Math.round(event.nativeEvent.layout.height))}
            style={{ alignItems: "center", maxWidth: "100%", gap: compact ? t.space.lg : t.space.xl }}>
            <View style={{ alignItems: "center", maxWidth: "100%", gap: t.space.lg }}>
              <Rise order={0}>
                <Text variant="label" tone="onSkyMute">
                  Welcome to
                </Text>
              </Rise>
              <Rise order={1}>
                <Wordmark size={markSize} color={t.c.onSky} draw />
              </Rise>
            </View>
            <Rise order={2}>
              <Text variant={compact ? "title" : "display"} tone="onSky" align="center" accessibilityRole="header" maxFontSizeMultiplier={1.3}>
                Your cloud.{"\n"}In full view.
              </Text>
            </Rise>
          </View>
        </View>

        <View onLayout={(event) => setGroundMeasured(Math.round(event.nativeEvent.layout.height))}>
          <LinearGradient
            colors={[withAlpha(t.c.skyTop, 0), withAlpha(t.c.skyTop, 0.42), withAlpha(t.c.skyTop, 0.68), withAlpha(t.c.skyTop, 0.84), withAlpha(t.c.skyTop, 0.94)]}
            locations={[0, 0.12, 0.34, 0.6, 1]}
            style={{ position: "absolute", left: 0, right: 0, top: -t.space.xl, bottom: 0, pointerEvents: "none" }}
          />
          <View style={{ width: "100%", maxWidth: MAX_WIDTH, alignSelf: "center", paddingTop: t.space.lg, paddingBottom: insets.bottom + t.space.lg, gap: t.space.lg }}>
            <Rise order={3}>
              <ProductTruths maxWidth={MAX_WIDTH} />
            </Rise>
            <View style={{ paddingLeft: sideLeft, paddingRight: sideRight, gap: t.space.md }}>
              <Rise order={4}>
                <Button title="Explore the demo workspace" size={compact ? "md" : "lg"} full onPress={exploreDemo} testID="welcome-explore-demo" />
              </Rise>
              <Rise order={5}>
                <SkyButton title="Connect a server" size={compact ? "md" : "lg"} onPress={() => router.push(routes.connect())} testID="welcome-connect" />
              </Rise>
            </View>
            <Rise order={6} style={{ paddingLeft: sideLeft, paddingRight: sideRight }}>
              <Text variant="meta" tone="onSkyMute" align="center">
                The demo workspace is sample data with a simulated engine. Nothing is deployed.
              </Text>
            </Rise>
          </View>
        </View>
      </ScrollView>
    </SkyBackdrop>
  );
}
