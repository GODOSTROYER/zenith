import { ArrowDown } from "lucide-react-native";
import Animated, { FadeIn, FadeOut } from "react-native-reanimated";

import { Icon, PressableScale, Text } from "@/components/ui";
import { useTheme } from "@/theme";

/** Floats over the foot of the log while follow is paused; resumes it. Detached, so it may carry a shadow. */
export function JumpToLatest({ onPress }: { onPress: () => void }) {
  const t = useTheme();
  return (
    <Animated.View
      entering={FadeIn.duration(t.duration.fast)}
      exiting={FadeOut.duration(t.duration.press)}
      pointerEvents="box-none"
      style={{ position: "absolute", left: 0, right: 0, bottom: t.space.md, alignItems: "center" }}>
      <PressableScale
        onPress={onPress}
        accessibilityLabel="Jump to latest line and resume following"
        style={{
          minHeight: t.hit,
          paddingHorizontal: t.space.lg,
          borderRadius: t.radius.pill,
          borderWidth: 1,
          borderColor: t.c.rule,
          backgroundColor: t.c.overlay,
          boxShadow: t.shadowRaised,
          flexDirection: "row",
          alignItems: "center",
          gap: t.space.sm,
        }}>
        <Icon icon={ArrowDown} size={16} strokeWidth={2} />
        <Text variant="secondary" style={{ fontFamily: t.font.uiSemi }}>
          Jump to latest
        </Text>
      </PressableScale>
    </Animated.View>
  );
}
