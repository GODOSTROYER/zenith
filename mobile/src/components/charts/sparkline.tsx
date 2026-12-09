import { useMemo } from "react";
import { View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";

import { useStatusColors, type StatusTone } from "@/components/ui";
import { useTheme } from "@/theme";

import { areaPath, linePath, paddedDomain, scaleLinear, spreadX, thinIndices, useMeasure } from "./shared";

export interface SparklineProps {
  points: number[];
  width?: number;
  height?: number;
  tone?: StatusTone;
  /** soft area under the line */
  fill?: boolean;
  /** fill the container's width (measured) instead of using `width` */
  fluid?: boolean;
  /** read by screen readers; without it the sparkline is treated as decoration */
  accessibilityLabel?: string;
}

const STROKE = 1.5;
const DOT = 2.5;
/** room for the end dot so it is never clipped */
const INSET = DOT + 0.5;

/** A word-sized trend: monotone line, optional wash, a dot on the latest value. */
export function Sparkline({ points, width = 72, height = 24, tone = "neutral", fill, fluid, accessibilityLabel }: SparklineProps) {
  const t = useTheme();
  const { fg } = useStatusColors(tone);
  const measured = useMeasure();
  const w = fluid ? measured.width : Math.max(0, width);

  const geometry = useMemo(() => {
    const finite = points.filter((v) => Number.isFinite(v));
    if (w <= INSET * 2 || height <= INSET * 2 || finite.length === 0) return null;
    const values = thinIndices(finite, Math.max(3, Math.floor(w / 2))).map((i) => finite[i]);
    const domain = paddedDomain(values);
    const y = scaleLinear(domain.min, domain.max, height - INSET, INSET);
    const xs = spreadX(values.length, STROKE / 2, w - INSET);
    const ys = values.map(y);
    const line = linePath(xs, ys);
    return {
      line,
      area: areaPath(line, xs[0], xs[xs.length - 1], height),
      endX: xs[xs.length - 1],
      endY: ys[ys.length - 1],
    };
  }, [points, w, height]);

  return (
    <View
      style={fluid ? { height, alignSelf: "stretch" } : { width: w, height }}
      onLayout={fluid ? measured.onLayout : undefined}
      accessible={Boolean(accessibilityLabel)}
      role={accessibilityLabel ? "img" : undefined}
      aria-label={accessibilityLabel}
      aria-hidden={accessibilityLabel ? undefined : true}
    >
      {w > 0 ? (
        <Svg width={w} height={height}>
          {geometry ? (
            <>
              {fill && geometry.area ? <Path d={geometry.area} fill={fg} fillOpacity={0.1} /> : null}
              {geometry.line ? <Path d={geometry.line} fill="none" stroke={fg} strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" /> : null}
              <Circle cx={geometry.endX} cy={geometry.endY} r={DOT} fill={fg} />
            </>
          ) : (
            <Line x1={0} y1={height / 2} x2={w} y2={height / 2} stroke={t.c.rule} strokeWidth={1} />
          )}
        </Svg>
      ) : null}
    </View>
  );
}
