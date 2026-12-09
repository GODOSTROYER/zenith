import type { ReactNode } from "react";
import { View } from "react-native";

import { Gimbal, GimbalStatus, type GimbalPresentation } from "@/components/gimbal";
import { Skeleton, Text } from "@/components/ui";
import { useTheme } from "@/theme";

export interface GimbalHeroProps {
  state: GimbalPresentation;
  size: number;
  /** the sentence under the status label */
  description: string;
  /** between the status and the sentence — the run's goal on the detail screen */
  children?: ReactNode;
  /** quiet context under the sentence, e.g. which run this is about */
  caption?: string;
  /** run state is still loading: hold a still pose and say nothing yet */
  loading?: boolean;
}

/**
 * The character with its status label. The canvas is decorative; the label and
 * the sentence carry the meaning, and are announced when they change.
 */
export function GimbalHero({ state, size, description, children, caption, loading }: GimbalHeroProps) {
  const t = useTheme();
  return (
    <View style={{ alignItems: "center", gap: t.space.md }}>
      <Gimbal state={loading ? "ready" : state} size={size} still={loading} />
      {loading ? (
        <View style={{ alignItems: "center", gap: t.space.sm, alignSelf: "stretch" }}>
          <Skeleton width={112} height={22} />
          <Skeleton width="70%" height={12} />
        </View>
      ) : (
        <View accessibilityLiveRegion="polite" style={{ alignItems: "center", gap: t.space.sm, alignSelf: "stretch" }}>
          {/* the wrapper centres the label whatever the chip's own alignment is */}
          <View style={{ alignSelf: "center" }}>
            <GimbalStatus state={state} />
          </View>
          {children}
          <Text variant="secondary" tone="mute" align="center" style={{ maxWidth: 320 }}>
            {description}
          </Text>
          {caption ? (
            <Text variant="meta" tone="faint" align="center" tabular>
              {caption}
            </Text>
          ) : null}
        </View>
      )}
    </View>
  );
}
