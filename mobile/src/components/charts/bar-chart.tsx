import { useMemo } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";
import Svg, { Line, Path } from "react-native-svg";

import { Text, useStatusColors, type StatusTone } from "@/components/ui";
import { useTheme } from "@/theme";

import { barPath, defaultFormatValue, extent, MONO_ADVANCE, scaleLinear, UI_ADVANCE, useMeasure } from "./shared";

export interface BarChartProps {
  data: { label: string; value: number; highlight?: boolean }[];
  /** total height, including the value labels above and the x labels below */
  height?: number;
  tone?: StatusTone;
  formatValue?: (value: number) => string;
  /** shown in place of the bars when `data` is empty */
  emptyLabel?: string;
  /** replaces the generated screen-reader summary */
  accessibilityLabel?: string;
}

const MAX_BAR = 24;
const CAP = 4;
/** width of the box a label is centred in; wider than any sensible label */
const LABEL_BOX = 140;

/** Where a label box sits so its text stays centred on the bar but never leaves the chart. */
function labelBox(center: number, textWidth: number, chartWidth: number): ViewStyle {
  if (center - textWidth / 2 < 0) return { left: 0, width: LABEL_BOX, alignItems: "flex-start" };
  if (center + textWidth / 2 > chartWidth) return { right: 0, width: LABEL_BOX, alignItems: "flex-end" };
  return { left: center - LABEL_BOX / 2, width: LABEL_BOX, alignItems: "center" };
}

/**
 * Columns from one baseline. Bars are quiet; a `highlight` bar takes the tone
 * (vermilion when the tone is neutral) and the others step back. Values sit on
 * the caps when they fit — otherwise only the highlighted (or tallest) bar is labelled.
 */
export function BarChart({ data, height = 120, tone = "neutral", formatValue = defaultFormatValue, emptyLabel = "No data", accessibilityLabel }: BarChartProps) {
  const t = useTheme();
  const neutral = useStatusColors("neutral").fg;
  const toned = useStatusColors(tone).fg;
  const { width, onLayout } = useMeasure();

  const valueSize = t.type.monoSmall.fontSize;
  const valueRow = t.type.monoSmall.lineHeight + t.space.hair;
  const labelRow = t.type.meta.lineHeight + t.space.xs;
  // Bars below zero carry their value under the bar, so they get a value row of their own above the x labels.
  const hasNegative = data.some((d) => Number.isFinite(d.value) && d.value < 0);
  const plotTop = valueRow;
  const plotBottom = Math.max(plotTop + 1, height - labelRow - (hasNegative ? valueRow : 0));

  const rows = useMemo(() => data.map((d) => ({ ...d, value: Number.isFinite(d.value) ? d.value : 0, text: formatValue(Number.isFinite(d.value) ? d.value : 0) })), [data, formatValue]);

  const layout = useMemo(() => {
    const n = rows.length;
    if (width <= 0 || n === 0) return null;
    const domain = extent(rows.map((d) => d.value));
    const lo = Math.min(0, domain.min);
    const hi = Math.max(0, domain.max);
    const y = scaleLinear(lo, hi === lo ? lo + 1 : hi, plotBottom, plotTop);
    const baseline = y(0);
    const slot = width / n;
    const barWidth = Math.max(1, Math.min(MAX_BAR, slot - 2, Math.max(3, slot * 0.62)));

    const anyHighlight = rows.some((d) => d.highlight);
    const widestValue = Math.max(...rows.map((d) => d.text.length)) * valueSize * MONO_ADVANCE;
    const allValuesFit = widestValue + t.space.xs <= slot;
    let tallest = 0;
    rows.forEach((d, i) => {
      if (Math.abs(d.value) > Math.abs(rows[tallest].value)) tallest = i;
    });
    const widestLabel = Math.max(...rows.map((d) => d.label.length)) * t.type.meta.fontSize * UI_ADVANCE;
    const labelStride = Math.max(1, Math.ceil((widestLabel + t.space.sm) / slot));

    const bars = rows.map((d, i) => {
      const center = slot * (i + 0.5);
      // A non-zero value always leaves a mark, even when it rounds below a pixel.
      const end = d.value === 0 ? baseline : d.value > 0 ? Math.min(y(d.value), baseline - 1) : Math.max(y(d.value), baseline + 1);
      return {
        key: `${i}-${d.label}`,
        label: d.label,
        text: d.text,
        highlight: Boolean(d.highlight),
        center,
        end,
        path: d.value === 0 ? "" : barPath(center - barWidth / 2, barWidth, baseline, end, CAP),
        showValue: allValuesFit || (anyHighlight ? Boolean(d.highlight) : i === tallest),
        showLabel: i % labelStride === 0,
        valueWidth: d.text.length * valueSize * MONO_ADVANCE,
        labelWidth: d.label.length * t.type.meta.fontSize * UI_ADVANCE,
      };
    });
    return { bars, baseline, anyHighlight };
  }, [rows, width, plotTop, plotBottom, valueSize, t]);

  const highlightColor = tone === "neutral" ? t.c.signal : toned;
  const baseColor = layout?.anyHighlight ? neutral : toned;
  const summary = accessibilityLabel ?? (rows.length > 0 ? rows.map((d) => `${d.label} ${d.text}`).join(", ") : emptyLabel);

  return (
    <View style={{ height }} onLayout={onLayout} accessible role="img" aria-label={summary}>
      {width > 0 && !layout ? (
        <View style={{ flex: 1, marginBottom: labelRow, borderBottomWidth: 1, borderBottomColor: t.c.rule, alignItems: "center", justifyContent: "center" }}>
          <Text variant="meta" tone="faint">
            {emptyLabel}
          </Text>
        </View>
      ) : null}
      {layout ? (
        <>
          <Svg width={width} height={height} style={StyleSheet.absoluteFill}>
            {layout.bars.map((bar) =>
              bar.path ? <Path key={bar.key} d={bar.path} fill={bar.highlight ? highlightColor : baseColor} fillOpacity={layout.anyHighlight && !bar.highlight ? 0.42 : 1} /> : null,
            )}
            <Line x1={0} y1={layout.baseline} x2={width} y2={layout.baseline} stroke={t.c.rule} strokeWidth={1} />
          </Svg>
          {layout.bars.map((bar) => {
            if (!bar.showValue) return null;
            const above = bar.end <= layout.baseline;
            return (
              <View
                key={`v-${bar.key}`}
                style={[styles.label, labelBox(bar.center, bar.valueWidth, width), above ? { bottom: height - bar.end + t.space.hair } : { top: bar.end + t.space.hair }]}
              >
                <Text variant="monoSmall" tone={bar.highlight ? "ink" : "mute"} tabular numberOfLines={1}>
                  {bar.text}
                </Text>
              </View>
            );
          })}
          {layout.bars.map((bar) =>
            bar.showLabel ? (
              <View key={`l-${bar.key}`} style={[styles.label, labelBox(bar.center, bar.labelWidth, width), { bottom: 0 }]}>
                <Text variant="meta" tone={bar.highlight ? "ink" : "faint"} numberOfLines={1}>
                  {bar.label}
                </Text>
              </View>
            ) : null,
          )}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { position: "absolute", pointerEvents: "none" },
});
