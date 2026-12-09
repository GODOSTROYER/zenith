import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { useStatusColors, type StatusTone } from "@/components/ui";
import { useTheme } from "@/theme";

import { clamp } from "./shared";

export interface RingGaugeProps {
  /** 0..1 */
  value: number;
  size?: number;
  thickness?: number;
  tone?: StatusTone;
  children?: ReactNode;
  /** what the ring measures, for screen readers ("Replicas ready") */
  accessibilityLabel?: string;
}

/** A share of a whole, drawn clockwise from 12 o'clock with round caps; `children` sit in the centre. */
export function RingGauge({ value, size = 64, thickness, tone = "neutral", children, accessibilityLabel }: RingGaugeProps) {
  const t = useTheme();
  const { fg } = useStatusColors(tone);
  const share = Number.isFinite(value) ? clamp(value, 0, 1) : 0;
  const stroke = Math.max(1, Math.min(thickness ?? Math.max(3, Math.round(size * 0.08)), size / 2));
  const center = size / 2;
  const radius = Math.max(0, center - stroke / 2);
  const circumference = 2 * Math.PI * radius;
  // Round caps add half a stroke at each end; a sliver shorter than that would read as a dot larger than its value.
  const arc = share * circumference;

  return (
    <View
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
      accessible
      role="progressbar"
      aria-label={accessibilityLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
    >
      {size > 0 ? (
        <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
          <Circle cx={center} cy={center} r={radius} fill="none" stroke={t.c.well} strokeWidth={stroke} />
          {share >= 1 ? (
            <Circle cx={center} cy={center} r={radius} fill="none" stroke={fg} strokeWidth={stroke} />
          ) : arc > 0 ? (
            <Circle
              cx={center}
              cy={center}
              r={radius}
              fill="none"
              stroke={fg}
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={[arc, circumference]}
              transform={`rotate(-90 ${center} ${center})`}
            />
          ) : null}
        </Svg>
      ) : null}
      {children}
    </View>
  );
}
