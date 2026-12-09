import { View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { useTheme } from "@/theme";

import { ZENITH_LETTER_ASPECT, ZENITH_LETTER_BOX, ZENITH_LETTER_PATHS } from "./geometry";
import { ZenithMark } from "./zenith-mark";

export interface WordmarkProps {
  /** height of the lettering and the symbol, in points. Default 20 */
  size?: number;
  /** defaults to `ink`; pass `t.c.onSky` on the sky */
  color?: string;
  /** show the Shift Register symbol before the lettering. Default true */
  symbol?: boolean;
  /** play the symbol's alignment once, on mount */
  draw?: boolean;
}

/** Symbol + the custom lowercase zenith lettering, read as one image named "Zenith". */
export function Wordmark({ size = 20, color, symbol = true, draw = false }: WordmarkProps) {
  const t = useTheme();
  const fill = color ?? t.c.ink;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="Zenith" style={{ flexDirection: "row", alignItems: "center", gap: size * 0.44 }}>
      {symbol ? <ZenithMark size={size} color={fill} draw={draw} /> : null}
      <Svg width={size * ZENITH_LETTER_ASPECT} height={size} viewBox={`0 0 ${ZENITH_LETTER_BOX.width} ${ZENITH_LETTER_BOX.height}`} fill={fill}>
        {ZENITH_LETTER_PATHS.map((d) => (
          <Path key={d} d={d} fillRule="evenodd" />
        ))}
      </Svg>
    </View>
  );
}
