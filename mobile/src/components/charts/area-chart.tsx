import { useMemo } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Circle, Line, Path } from "react-native-svg";

import { Text, useStatusColors, type StatusTone } from "@/components/ui";
import { useTheme } from "@/theme";

import { AreaChartScrub } from "./area-chart-scrub";
import { areaPath, defaultFormatValue, extent, linePath, niceTicks, paddedDomain, scaleLinear, spreadX, thinIndices, timeLabels, useMeasure } from "./shared";

export interface AreaChartProps {
  points: { t: string; v: number }[];
  /** total height, including the time labels under the plot */
  height?: number;
  tone?: StatusTone;
  /** formats axis and scrub labels, e.g. (v) => `${v} ms` */
  formatValue?: (value: number) => string;
  /** drag to scrub a value (default true) */
  interactive?: boolean;
  /** formats `t` for the time labels and the scrub readout. Default: clock time or date when `t` is an ISO timestamp, otherwise `t` as given */
  formatTime?: (t: string) => string;
  /** start the value axis at zero. Default: automatic — zero when the data sits near it, fitted otherwise */
  zeroBased?: boolean;
  /** shown in place of the plot when `points` is empty */
  emptyLabel?: string;
  /** replaces the generated screen-reader summary */
  accessibilityLabel?: string;
}

const STROKE = 2;
/** half a tick label, so the top rule's label is never clipped */
const PAD_TOP = 8.5;
const PAD_BOTTOM = 0.5;
const INSET = STROKE / 2;
/** radius of the dot drawn when the series has a single point */
const LONE_DOT = STROKE * 2;

/**
 * One series over time: a 2px line over a wash of its own colour, three quiet
 * rules with round tick values in a right gutter, first and last time below.
 * Hold or drag to read any point.
 */
export function AreaChart({ points, height = 160, tone = "neutral", formatValue = defaultFormatValue, interactive = true, formatTime, zeroBased, emptyLabel = "No data", accessibilityLabel }: AreaChartProps) {
  const t = useTheme();
  const { fg } = useStatusColors(tone);
  const plot = useMeasure();

  // Size-independent: the value axis is decided from every point, so the gutter is stable before the plot is measured.
  const series = useMemo(() => {
    const clean = points.filter((p) => Number.isFinite(p.v));
    if (clean.length === 0) return null;
    const values = clean.map((p) => p.v);
    const range = extent(values);
    let domain = paddedDomain(values);
    if (zeroBased ?? (domain.min >= 0 && domain.min <= domain.max * 0.5)) {
      domain = { min: Math.min(0, domain.min), max: Math.max(0, domain.max) };
    }
    const time = timeLabels(clean[0].t, clean[clean.length - 1].t);
    return {
      clean,
      values,
      range,
      ticks: niceTicks(domain),
      axisTime: formatTime ?? time.axis,
      detailTime: formatTime ?? time.detail,
    };
  }, [points, zeroBased, formatTime]);

  const geometry = useMemo(() => {
    if (!series || plot.width <= INSET * 2 || plot.height <= PAD_TOP + PAD_BOTTOM) return null;
    // More points than pixels adds weight, not information: keep the shape, drop the rest.
    const kept = thinIndices(series.values, Math.max(3, Math.floor(plot.width / 2))).map((i) => series.clean[i]);
    const [lo, mid, hi] = series.ticks;
    const y = scaleLinear(lo, hi, plot.height - PAD_BOTTOM, PAD_TOP);
    // A lone point is drawn as a dot at the latest edge, pulled in by its radius so it is not clipped.
    const xs = kept.length === 1 ? [plot.width - LONE_DOT - INSET] : spreadX(kept.length, INSET, plot.width - INSET);
    const ys = kept.map((p) => y(p.v));
    const line = linePath(xs, ys);
    return {
      kept,
      xs,
      ys,
      line,
      area: areaPath(line, xs[0], xs[xs.length - 1], y(lo)),
      rules: [y(hi), y(mid), y(lo)],
    };
  }, [series, plot.width, plot.height]);

  const tickLabels = series ? [series.ticks[2], series.ticks[1], series.ticks[0]].map(formatValue) : [];
  const first = series ? series.axisTime(series.clean[0].t) : "";
  const last = series ? series.axisTime(series.clean[series.clean.length - 1].t) : "";
  const summary =
    accessibilityLabel ??
    (series
      ? `${first} to ${last}. Latest ${formatValue(series.values[series.values.length - 1])}, low ${formatValue(series.range.min)}, high ${formatValue(series.range.max)}.`
      : emptyLabel);

  return (
    <View style={{ height, flexDirection: "row" }} accessible role="img" aria-label={summary}>
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1 }} onLayout={plot.onLayout}>
          {!series && plot.width > 0 ? (
            <View style={{ flex: 1, borderBottomWidth: 1, borderBottomColor: t.c.rule, alignItems: "center", justifyContent: "center" }}>
              <Text variant="meta" tone="faint">
                {emptyLabel}
              </Text>
            </View>
          ) : null}
          {geometry ? (
            <Svg width={plot.width} height={plot.height} style={StyleSheet.absoluteFill}>
              {geometry.rules.map((ruleY, i) => (
                <Line key={i} x1={0} y1={ruleY} x2={plot.width} y2={ruleY} stroke={t.c.rule} strokeWidth={1} />
              ))}
              {geometry.area ? <Path d={geometry.area} fill={fg} fillOpacity={0.1} /> : null}
              {geometry.line ? (
                <Path d={geometry.line} fill="none" stroke={fg} strokeWidth={STROKE} strokeLinecap="round" strokeLinejoin="round" />
              ) : (
                <Circle cx={geometry.xs[0]} cy={geometry.ys[0]} r={LONE_DOT} fill={fg} />
              )}
            </Svg>
          ) : null}
          {geometry && interactive ? (
            <AreaChartScrub
              width={plot.width}
              height={plot.height}
              xs={geometry.xs}
              ys={geometry.ys}
              points={geometry.kept}
              tone={tone}
              formatValue={formatValue}
              formatTime={series?.detailTime ?? String}
            />
          ) : null}
        </View>
        <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: t.space.xs, minHeight: t.type.monoSmall.lineHeight }}>
          <Text variant="monoSmall" tone="faint" tabular numberOfLines={1}>
            {series && series.clean.length > 1 ? first : ""}
          </Text>
          <Text variant="monoSmall" tone="faint" tabular numberOfLines={1}>
            {last}
          </Text>
        </View>
      </View>
      {series ? (
        <View style={{ marginLeft: t.space.sm }}>
          {/* Zero-height sizer: gives the gutter the width of its widest label, at any text size. */}
          <View style={{ height: 0, overflow: "hidden" }}>
            {tickLabels.map((label, i) => (
              <Text key={i} variant="monoSmall" tabular numberOfLines={1}>
                {label}
              </Text>
            ))}
          </View>
          {geometry
            ? tickLabels.map((label, i) => (
                <View key={i} style={{ position: "absolute", right: 0, top: geometry.rules[i], transform: [{ translateY: "-50%" }] }}>
                  <Text variant="monoSmall" tone="faint" tabular numberOfLines={1}>
                    {label}
                  </Text>
                </View>
              ))
            : null}
        </View>
      ) : null}
    </View>
  );
}
