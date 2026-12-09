import { LinearGradient } from "expo-linear-gradient";
import { View, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "@/theme";

import { fade } from "./sky-geometry";

export interface HorizonRuleProps {
  /** a soft vermilion haze rising from the line — for hero areas on dark ground or on the sky */
  glow?: boolean;
  /** let the line fade out toward both ends, as a horizon does, instead of running edge to edge */
  fade?: boolean;
  style?: StyleProp<ViewStyle>;
}

const GLOW_HEIGHT = 20;

/**
 * The vermilion horizon line — a 1px signature rule under hero areas. It takes
 * 1pt of layout whatever the options; the glow is drawn above it, out of flow.
 */
export function HorizonRule({ glow = false, fade: fadeEnds = false, style }: HorizonRuleProps) {
  const t = useTheme();
  const line = t.c.skyHorizon;
  const clear = fade(line, 0);
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" aria-hidden style={[{ height: 1, backgroundColor: fadeEnds ? undefined : line }, style]}>
      {glow ? (
        <LinearGradient
          colors={[clear, fade(line, 0.04), fade(line, 0.16)]}
          locations={[0, 0.55, 1]}
          style={{ position: "absolute", left: 0, right: 0, bottom: 1, height: GLOW_HEIGHT, pointerEvents: "none" }}
        />
      ) : null}
      {fadeEnds ? <LinearGradient colors={[clear, line, line, clear]} locations={[0, 0.22, 0.78, 1]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: 1 }} /> : null}
    </View>
  );
}
