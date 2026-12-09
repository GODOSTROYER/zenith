import { View } from "react-native";

import { useStatusColors, type StatusTone } from "@/components/ui";
import { useTheme } from "@/theme";

import { ratio } from "./shared";

export interface MeterProps {
  /** 0..max */
  value: number;
  max: number;
  tone?: StatusTone;
  /** marker position, e.g. a budget line */
  marker?: number;
  height?: number;
  /** what is being measured, for screen readers ("Monthly spend") */
  accessibilityLabel?: string;
}

/** how far the marker tick stands proud of the track, each side */
const OVERHANG = 3;

/** A level against a limit. The fill carries the tone; the marker is a line the level is read against. */
export function Meter({ value, max, tone = "neutral", marker, height = 6, accessibilityLabel }: MeterProps) {
  const t = useTheme();
  const { fg } = useStatusColors(tone);
  const share = ratio(value, max);
  const hasMarker = marker !== undefined && Number.isFinite(marker) && max > 0;
  const markerShare = hasMarker ? ratio(marker, max) : 0;
  const safeMax = Number.isFinite(max) && max > 0 ? max : 0;

  return (
    <View
      style={{ height }}
      accessible
      role="progressbar"
      aria-label={accessibilityLabel}
      aria-valuemin={0}
      aria-valuemax={safeMax}
      aria-valuenow={share * safeMax}
    >
      <View style={{ height, borderRadius: height / 2, backgroundColor: t.c.well, overflow: "hidden" }}>
        {share > 0 ? <View style={{ width: `${share * 100}%`, minWidth: height, height, borderRadius: height / 2, backgroundColor: fg }} /> : null}
      </View>
      {hasMarker ? (
        // A zero-width anchor at the marker's share keeps the 2px tick centred on it without measuring.
        <View style={{ position: "absolute", top: -OVERHANG, bottom: -OVERHANG, left: `${markerShare * 100}%`, width: 0, alignItems: "center", pointerEvents: "none" }}>
          <View style={{ width: 2, flex: 1, borderRadius: 1, backgroundColor: t.c.ink }} />
        </View>
      ) : null}
    </View>
  );
}
