import { useState } from "react";
import { Pressable } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";

import { Text } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { ease, PRESS_SCALE, useTheme } from "@/theme";

import { withAlpha } from "./with-alpha";

/** Matches the kit `Button` heights so it sits level with the primary beside it. */
const HEIGHT = { md: 46, lg: 54 } as const;

/**
 * The secondary action on the sky: a translucent porcelain outline. The kit's
 * `secondary` follows the app theme and would turn into a light slab on the
 * night sky in Light, so this one is drawn from the sky tokens, which are the
 * same in every theme.
 */
export function SkyButton({ title, onPress, size = "lg", testID }: { title: string; onPress: () => void; size?: "md" | "lg"; testID?: string }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const [pressed, setPressed] = useState(false);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      pressRetentionOffset={16}
      onPressIn={() => setPressed(true)}
      onPressOut={() => setPressed(false)}
      onPress={() => {
        haptic.tap();
        onPress();
      }}>
      <Animated.View
        style={{
          height: HEIGHT[size],
          paddingHorizontal: t.space.xl,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: t.radius.control,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: withAlpha(t.c.onSky, pressed ? 0.6 : 0.38),
          backgroundColor: withAlpha(t.c.onSky, pressed ? 0.16 : 0.08),
          // the fill and the edge answer the press at once; only the scale travels, and not under reduced motion
          transform: [{ scale: pressed && !reduced ? PRESS_SCALE : 1 }],
          transitionProperty: "transform",
          transitionDuration: t.duration.press,
          transitionTimingFunction: ease.cssOut,
        }}>
        <Text variant="button" tone="onSky" numberOfLines={1}>
          {title}
        </Text>
      </Animated.View>
    </Pressable>
  );
}
