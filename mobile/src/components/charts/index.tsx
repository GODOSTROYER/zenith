/**
 * Data-viz primitives (react-native-svg + views). One chart per file; this is
 * the only import path screens use: `import { AreaChart } from "@/components/charts"`.
 *
 * Shared rules: colour comes from the tone (`neutral` unless the data means a
 * status), numbers are mono and tabular, charts fill their container's width
 * and draw nothing until it is measured, and empty / single-point / flat data
 * is always safe to pass.
 */
export { AreaChart, type AreaChartProps } from "./area-chart";
export { BarChart, type BarChartProps } from "./bar-chart";
export { Meter, type MeterProps } from "./meter";
export { RingGauge, type RingGaugeProps } from "./ring-gauge";
export { Sparkline, type SparklineProps } from "./sparkline";
export { StackedBar, type StackedBarProps } from "./stacked-bar";
