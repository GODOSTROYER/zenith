import { ChevronRight } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import Animated, { useReducedMotion } from "react-native-reanimated";

import { Icon, Text } from "@/components/ui";
import { ease, useTheme } from "@/theme";

/** A closed-by-default detail: technical payloads stay one tap away instead of on the page. */
export function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: t.space.xs }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((current) => !current)}
        style={({ pressed }) => ({ minHeight: t.hit, flexDirection: "row", alignItems: "center", gap: t.space.xs, opacity: pressed ? 0.6 : 1 })}>
        <Animated.View
          style={{
            transform: [{ rotate: open ? "90deg" : "0deg" }],
            transitionProperty: "transform",
            transitionDuration: reduced ? 0 : t.duration.fast,
            transitionTimingFunction: ease.cssOut,
          }}>
          <Icon icon={ChevronRight} tone="faint" size={14} strokeWidth={2} />
        </Animated.View>
        <Text variant="secondary" tone="mute">
          {label}
        </Text>
      </Pressable>
      {open ? children : null}
    </View>
  );
}
