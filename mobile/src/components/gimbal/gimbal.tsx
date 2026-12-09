import type { StyleProp, ViewStyle } from "react-native";
import { View } from "react-native";

import { useStatusColors } from "@/components/ui";
import { useTheme } from "@/theme";

import { GimbalCore } from "./gimbal-core";
import { gimbalGeometry } from "./gimbal-geometry";
import { GimbalGlow } from "./gimbal-glow";
import { gimbalPalette } from "./gimbal-palette";
import { GimbalRing } from "./gimbal-ring";
import { GIMBAL_PRESENTATION, type GimbalPresentation } from "./gimbal-state";
import { useGimbalMotion } from "./use-gimbal-motion";

export interface GimbalProps {
  state: GimbalPresentation;
  size?: number;
  /** static pose, no idle motion (also forced by reduced motion) */
  still?: boolean;
  /** hold the current pose without changing it, e.g. while the character is covered */
  paused?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Gimbal — the Navigator's character: a warm core inside rings that keep level.
 *
 * The drawing is decorative and hidden from assistive technology. Pose, motion
 * and the colour of the outer light all come from `state`; always pair it with
 * `GimbalStatus`, which says the same thing in words.
 */
export function Gimbal({ state, size = 96, still = false, paused = false, style }: GimbalProps) {
  const t = useTheme();
  const info = GIMBAL_PRESENTATION[state];
  // Neutral lifecycle states resolve to the neutral tone here: never Verified's green.
  const { fg: accent } = useStatusColors(info.tone);
  const palette = gimbalPalette(t.dark);
  const geometry = gimbalGeometry(size);
  const { sim, blink, ack } = useGimbalMotion(state, still, paused);

  const strength = !info.workflow ? 0.12 : state === "applying" ? 0.42 : 0.36;

  return (
    <View
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[{ width: size, height: size, pointerEvents: "none" }, style]}>
      <GimbalGlow sim={sim} ack={ack} geometry={geometry} accent={accent} strength={strength} />
      {geometry.rings.map((index) => (
        <GimbalRing key={index} sim={sim} index={index} geometry={geometry} palette={palette} accent={accent} />
      ))}
      <GimbalCore sim={sim} blink={blink} geometry={geometry} palette={palette} />
      {geometry.layered ? geometry.rings.map((index) => <GimbalRing key={index} sim={sim} index={index} geometry={geometry} palette={palette} accent={accent} front />) : null}
    </View>
  );
}
