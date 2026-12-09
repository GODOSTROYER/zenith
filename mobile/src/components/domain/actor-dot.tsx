import { Cog, Sparkles, UserRound } from "lucide-react-native";
import { View } from "react-native";

import { Text, useStatusColors } from "@/components/ui";
import type { Actor } from "@/lib/types";
import { useTheme } from "@/theme";

const KIND: Record<Actor["type"], string> = { user: "person", navigator: "Navigator", system: "system" };

/**
 * Who did it. Agent work is always visibly agent work: the Navigator is the
 * violet sparkle (violet is used for nothing else), a person is a quiet neutral
 * avatar, the system a neutral gear.
 */
export function ActorDot({ actor, showName = true, size = 20 }: { actor: Actor; showName?: boolean; /** tile diameter */ size?: number }) {
  const t = useTheme();
  const { fg, bg } = useStatusColors(actor.type === "navigator" ? "nav" : "neutral");
  const Glyph = actor.type === "navigator" ? Sparkles : actor.type === "system" ? Cog : UserRound;
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={`${actor.name}, ${KIND[actor.type]}`} style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm, flexShrink: 1 }}>
      <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: bg }}>
        <Glyph size={Math.round(size * 0.6)} color={fg} strokeWidth={2} />
      </View>
      {showName ? (
        <Text variant="secondary" tone="mute" numberOfLines={1} style={{ flexShrink: 1 }}>
          {actor.name}
        </Text>
      ) : null}
    </View>
  );
}
