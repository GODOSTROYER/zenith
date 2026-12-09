import { View } from "react-native";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";

import { SkyBackdrop } from "@/components/brand";
import { Text } from "@/components/ui";
import { duration, useTheme } from "@/theme";

/** Fades the sentence in over the "still reading" bars. Opacity only, so it stays under reduced motion. */
const SENTENCE_IN = FadeIn.duration(duration.base).reduceMotion(ReduceMotion.Never);

interface StatusBandProps {
  /** the one status sentence; `null` while health is still being read */
  sentence: string | null;
  /** quiet facts under it, already in words */
  facts: string[];
}

/**
 * The focal point of the Overview: one sentence on the sky that answers "is
 * everything fine, and does anything need me". Text keeps to the ink overhead;
 * the generous bottom padding leaves the horizon and its glow clear.
 */
export function StatusBand({ sentence, facts }: StatusBandProps) {
  const t = useTheme();
  const line = facts.join(" · ");

  return (
    <SkyBackdrop variant="band">
      <View
        accessible
        accessibilityRole="summary"
        accessibilityLiveRegion="polite"
        accessibilityLabel={`${sentence ?? "Reading health."} ${line}`}
        style={{ paddingHorizontal: t.space.gutter, paddingTop: t.space.xl, paddingBottom: t.space.huge, gap: t.space.sm }}>
        {sentence ? (
          <Animated.View entering={SENTENCE_IN}>
            <Text variant="title" tone="onSky">
              {sentence}
            </Text>
          </Animated.View>
        ) : (
          <StillReading />
        )}
        <Text variant="secondary" tone="onSkyMute" tabular>
          {line}
        </Text>
      </View>
    </SkyBackdrop>
  );
}

/** Two bars where the sentence will be, at the sentence's own line height so the band does not jump. */
function StillReading() {
  const t = useTheme();
  const bar = { height: t.space.lg, borderRadius: t.radius.chip, backgroundColor: t.c.onSkyMute, opacity: 0.22 } as const;
  const line = { height: t.type.title.lineHeight, justifyContent: "center" } as const;
  return (
    <View>
      <View style={line}>
        <View style={[bar, { width: "78%" }]} />
      </View>
      <View style={line}>
        <View style={[bar, { width: "46%" }]} />
      </View>
    </View>
  );
}
