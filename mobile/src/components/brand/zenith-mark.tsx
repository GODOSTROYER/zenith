import { StyleSheet, View } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { ease, useTheme } from "@/theme";

import { ZENITH_SYMBOL_BOX, ZENITH_SYMBOL_PATHS } from "./geometry";

export interface ZenithMarkProps {
  /** edge length in points. Default 20 */
  size?: number;
  /** defaults to `ink`; pass `t.c.onSky` on the sky */
  color?: string;
  /** play the two shapes sliding into alignment, once, on mount */
  draw?: boolean;
}

/** How far each shape starts from its place, on the 32-unit grid, and how long it takes to settle. */
const DRAW_OFFSET = 3;
const DRAW_MS = 600;

const VIEW_BOX = `0 0 ${ZENITH_SYMBOL_BOX} ${ZENITH_SYMBOL_BOX}`;

/**
 * The Shift Register symbol. With `draw`, the upper shape starts 3 units high
 * and the lower 3 units low, and both slide level once (600ms, ease-out) —
 * the register shifting into place. Reduced motion shows it already aligned.
 */
export function ZenithMark({ size = 20, color, draw = false }: ZenithMarkProps) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const fill = color ?? t.c.ink;

  if (!draw || reduced) {
    return (
      <Svg width={size} height={size} viewBox={VIEW_BOX} fill={fill}>
        {ZENITH_SYMBOL_PATHS.map((d) => (
          <Path key={d} d={d} />
        ))}
      </Svg>
    );
  }

  const offset = (DRAW_OFFSET * size) / ZENITH_SYMBOL_BOX;
  return (
    <View style={{ width: size, height: size }}>
      {ZENITH_SYMBOL_PATHS.map((d, index) => (
        <Animated.View
          key={d}
          style={[
            StyleSheet.absoluteFill,
            {
              animationName: { from: { transform: [{ translateY: index === 0 ? -offset : offset }] }, to: { transform: [{ translateY: 0 }] } },
              animationDuration: DRAW_MS,
              animationTimingFunction: ease.cssOut,
              animationFillMode: "both",
            },
          ]}
        >
          <Svg width={size} height={size} viewBox={VIEW_BOX} fill={fill}>
            <Path d={d} />
          </Svg>
        </Animated.View>
      ))}
    </View>
  );
}
