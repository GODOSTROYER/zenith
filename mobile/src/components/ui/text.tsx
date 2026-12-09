import type { ComponentRef, Ref } from "react";
import { Text as RNText, type TextProps as RNTextProps, type TextStyle } from "react-native";

import { useTheme, type TextVariant } from "@/theme";

import { toneColor, type Tone } from "./tone";

export interface TextProps extends RNTextProps {
  variant?: TextVariant;
  tone?: Tone;
  align?: "left" | "center" | "right";
  /** tabular numerals — use for every metric, cost, count and id (on by default for `figure`) */
  tabular?: boolean;
  ref?: Ref<ComponentRef<typeof RNText>>;
}

/** The only way text reaches the screen: a named style from the type scale in a theme tone. */
export function Text({ variant = "body", tone = "ink", align, tabular, style, ...props }: TextProps) {
  const t = useTheme();
  const numeric = tabular ?? variant === "figure";
  return <RNText {...props} style={[t.type[variant] as TextStyle, { color: toneColor(t.c, tone) }, align && { textAlign: align }, numeric && TABULAR, style]} />;
}

const TABULAR: TextStyle = { fontVariant: ["tabular-nums"] };
