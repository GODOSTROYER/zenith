import { View, type ViewStyle } from "react-native";

import { palettes, useTheme, type Palette, type ThemeName } from "@/theme";

const WIDTH = 120;
const HEIGHT = 88;

function Line({ color, width }: { color: string; width: `${number}%` }) {
  const t = useTheme();
  return <View style={{ width, height: t.space.xs, borderRadius: t.space.hair, backgroundColor: color }} />;
}

/** A tiny screen drawn in one palette: ground, a title line, two surface rows, one vermilion dot. */
function MiniScreen({ palette }: { palette: Palette }) {
  const t = useTheme();
  const row: ViewStyle = {
    flexDirection: "row",
    alignItems: "center",
    gap: t.space.sm,
    padding: t.space.sm,
    borderRadius: t.radius.chip,
    borderCurve: "continuous",
    borderWidth: 1,
    borderColor: palette.rule,
    backgroundColor: palette.surface,
  };
  return (
    <View style={{ width: WIDTH, height: HEIGHT, backgroundColor: palette.ground, padding: t.space.sm, gap: t.space.sm, justifyContent: "center" }}>
      <Line color={palette.ink} width="45%" />
      <View style={row}>
        <View style={{ width: t.space.sm, height: t.space.sm, borderRadius: t.radius.pill, backgroundColor: palette.signal }} />
        <View style={{ flex: 1, gap: t.space.xs }}>
          <Line color={palette.ink} width="70%" />
          <Line color={palette.inkFaint} width="45%" />
        </View>
      </View>
      <View style={row}>
        <View style={{ flex: 1, gap: t.space.xs }}>
          <Line color={palette.inkMute} width="80%" />
          <Line color={palette.inkFaint} width="55%" />
        </View>
      </View>
    </View>
  );
}

/**
 * Miniature of a theme, drawn from that theme's real tokens rather than the
 * active one. `themes` with two entries (System) shows them side by side.
 */
export function ThemeSwatch({ themes }: { themes: ThemeName[] }) {
  const t = useTheme();
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={{
        width: WIDTH,
        height: HEIGHT,
        flexDirection: "row",
        borderRadius: t.radius.control,
        borderCurve: "continuous",
        borderWidth: 1,
        borderColor: t.c.controlRule,
        overflow: "hidden",
      }}>
      {themes.map((name, index) => (
        // Each half is a full-width screen clipped by its column, so System reads as two real themes meeting.
        <View key={name} style={{ flex: 1, overflow: "hidden", alignItems: index === 0 ? "flex-start" : "flex-end" }}>
          <MiniScreen palette={palettes[name]} />
        </View>
      ))}
    </View>
  );
}
