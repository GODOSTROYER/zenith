import type { LucideIcon } from "lucide-react-native";

import { useTheme } from "@/theme";

import { toneColor, type Tone } from "./tone";

/** Lucide icon in a theme tone: `<Icon icon={Rocket} tone="mute" size={18} />`. */
export function Icon({ icon: Glyph, tone = "ink", size = 18, strokeWidth = 1.65 }: { icon: LucideIcon; tone?: Tone; size?: number; strokeWidth?: number }) {
  const t = useTheme();
  return <Glyph size={size} color={toneColor(t.c, tone)} strokeWidth={strokeWidth} />;
}
