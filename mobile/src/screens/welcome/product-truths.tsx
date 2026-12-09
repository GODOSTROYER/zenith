import { useEffect, useRef, useState, type ComponentRef } from "react";
import { AccessibilityInfo, Pressable, ScrollView, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";

import { Text } from "@/components/ui";
import { haptic } from "@/lib/haptics";
import { ease, useTheme } from "@/theme";

/** What the product does, in its own words (PRODUCT.md). No claims beyond the mechanism. */
const TRUTHS = [
  "Every change becomes a readable plan with a visible cost before it applies.",
  "Every deploy ends in a live URL and leaves a rollback point.",
  "A Navigator that acts only through typed, audited actions.",
] as const;

/** How long one line is held before the next arrives. */
const DWELL_MS = 5600;

/**
 * Three product truths, one at a time. Swipe between them, or tap the dots for
 * the next one. It advances on its own until the reader touches it, then it is
 * theirs. It never moves by itself under reduced motion or a screen reader.
 */
export function ProductTruths({ maxWidth }: { maxWidth: number }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const screen = useWindowDimensions();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  /** the line in view, readable from effects without following it */
  const current = useRef(0);
  const [measured, setMeasured] = useState(0);
  const [index, setIndex] = useState(0);
  const [handsOff, setHandsOff] = useState(true);
  const [screenReader, setScreenReader] = useState(false);

  const page = measured || Math.min(screen.width, maxWidth);
  const auto = handsOff && !reduced && !screenReader && measured > 0;

  useEffect(() => {
    // react-native-web always answers "enabled"; the page stays swipeable and tappable there either way.
    if (process.env.EXPO_OS === "web") return;
    let alive = true;
    AccessibilityInfo.isScreenReaderEnabled()
      .then((enabled) => {
        if (alive) setScreenReader(enabled);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener("screenReaderChanged", setScreenReader);
    return () => {
      alive = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    if (!auto) return;
    const timer = setTimeout(() => scroller.current?.scrollTo({ x: ((index + 1) % TRUTHS.length) * page, animated: true }), DWELL_MS);
    return () => clearTimeout(timer);
  }, [auto, index, page]);

  // A new width (rotation, a resized window) would leave the strip between two lines.
  useEffect(() => {
    if (measured > 0) scroller.current?.scrollTo({ x: current.current * measured, animated: false });
  }, [measured]);

  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const at = Math.max(0, Math.min(TRUTHS.length - 1, Math.round(event.nativeEvent.contentOffset.x / page)));
    current.current = at;
    setIndex(at);
  };

  const next = () => {
    haptic.select();
    setHandsOff(false);
    scroller.current?.scrollTo({ x: ((index + 1) % TRUTHS.length) * page, animated: !reduced });
  };

  return (
    <View onLayout={(event) => setMeasured(Math.round(event.nativeEvent.layout.width))} onTouchStart={() => setHandsOff(false)}>
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={32}
        onScroll={onScroll}
        onScrollBeginDrag={() => setHandsOff(false)}>
        {TRUTHS.map((truth, position) => (
          <View key={truth} style={{ width: page, paddingHorizontal: t.space.xxl, justifyContent: "center" }}>
            <Text variant="body" tone="onSky" align="center" accessibilityLabel={`${truth} ${position + 1} of ${TRUTHS.length}.`}>
              {truth}
            </Text>
          </View>
        ))}
      </ScrollView>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Show the next line"
        accessibilityValue={{ text: `${index + 1} of ${TRUTHS.length}` }}
        onPress={next}
        style={{ alignSelf: "center", minHeight: t.hit, paddingHorizontal: t.space.xl, flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
        {TRUTHS.map((truth, position) => (
          <Animated.View
            key={truth}
            style={{
              width: t.space.sm,
              height: t.space.sm,
              borderRadius: t.radius.pill,
              backgroundColor: t.c.onSky,
              opacity: position === index ? 1 : 0.32,
              transitionProperty: "opacity",
              transitionDuration: t.duration.fast,
              transitionTimingFunction: ease.cssOut,
            }}
          />
        ))}
      </Pressable>
    </View>
  );
}
