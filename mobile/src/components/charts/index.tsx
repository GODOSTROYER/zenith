/**
 * Data-viz primitives (react-native-svg). FOUNDATION STUB: prop contracts are
 * stable; the charts work package replaces the bodies. Adding optional props is fine.
 */
import type { ReactNode } from "react";
import { View } from "react-native";

import type { StatusTone } from "@/components/ui";
import { useTheme } from "@/theme";

export interface SparklineProps {
  points: number[];
  width?: number;
  height?: number;
  tone?: StatusTone;
  /** soft area under the line */
  fill?: boolean;
}
export function Sparkline({ width = 72, height = 24 }: SparklineProps) {
  const t = useTheme();
  return <View style={{ width, height, borderBottomWidth: 1, borderBottomColor: t.c.rule }} />;
}

export interface AreaChartProps {
  points: { t: string; v: number }[];
  height?: number;
  tone?: StatusTone;
  /** formats axis and scrub labels, e.g. (v) => `${v} ms` */
  formatValue?: (value: number) => string;
  /** drag to scrub a value (default true) */
  interactive?: boolean;
}
export function AreaChart({ height = 160 }: AreaChartProps) {
  const t = useTheme();
  return <View style={{ height, borderBottomWidth: 1, borderBottomColor: t.c.rule }} />;
}

export interface BarChartProps {
  data: { label: string; value: number; highlight?: boolean }[];
  height?: number;
  tone?: StatusTone;
  formatValue?: (value: number) => string;
}
export function BarChart({ height = 120 }: BarChartProps) {
  const t = useTheme();
  return <View style={{ height, borderBottomWidth: 1, borderBottomColor: t.c.rule }} />;
}

export interface MeterProps {
  /** 0..max */
  value: number;
  max: number;
  tone?: StatusTone;
  /** marker position, e.g. a budget line */
  marker?: number;
  height?: number;
}
export function Meter({ height = 6 }: MeterProps) {
  const t = useTheme();
  return <View style={{ height, borderRadius: height / 2, backgroundColor: t.c.well }} />;
}

export interface RingGaugeProps {
  /** 0..1 */
  value: number;
  size?: number;
  thickness?: number;
  tone?: StatusTone;
  children?: ReactNode;
}
export function RingGauge({ size = 64, children }: RingGaugeProps) {
  const t = useTheme();
  return <View style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 4, borderColor: t.c.rule, alignItems: "center", justifyContent: "center" }}>{children}</View>;
}

export interface StackedBarProps {
  segments: { key: string; value: number; tone?: StatusTone }[];
  height?: number;
}
/** One horizontal bar split into proportional segments (cost by node, replicas ready). */
export function StackedBar({ height = 8 }: StackedBarProps) {
  const t = useTheme();
  return <View style={{ height, borderRadius: height / 2, backgroundColor: t.c.well }} />;
}
