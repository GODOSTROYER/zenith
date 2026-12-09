import type { LucideIcon } from "lucide-react-native";
import { ActivityIndicator, Text as RNText, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";

import { useTheme, type Palette } from "@/theme";

import { a11yState } from "./a11y";
import { AnimatedPressable, fireHaptic, usePressScale, type PressHaptic } from "./press";
import { Text } from "./text";

export interface ButtonProps {
  title: string;
  onPress?: () => void;
  /** primary = vermilion action · nav = Navigator violet (Navigator surfaces only) */
  variant?: "primary" | "secondary" | "ghost" | "danger" | "nav";
  size?: "sm" | "md" | "lg";
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  loading?: boolean;
  disabled?: boolean;
  /** shown under a disabled button — disabled controls explain themselves */
  disabledReason?: string;
  /** stretch to the container width */
  full?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  /** haptic fired with the press (default "tap"; "commit" for deploy / approve / roll back; "none" if the caller fires its own) */
  haptic?: PressHaptic;
  accessibilityHint?: string;
}

type Variant = NonNullable<ButtonProps["variant"]>;

const HEIGHT = { sm: 36, md: 46, lg: 54 } as const;

function colors(c: Palette, variant: Variant, disabled: boolean, pressed: boolean): { bg: string; fg: string; border: string | null } {
  if (disabled) {
    // A disabled button keeps its shape and gives up its colour: quiet fill, ghost ink.
    if (variant === "ghost") return { bg: "transparent", fg: c.inkGhost, border: null };
    if (variant === "secondary") return { bg: "transparent", fg: c.inkGhost, border: c.rule };
    return { bg: c.press, fg: c.inkGhost, border: null };
  }
  switch (variant) {
    case "secondary":
      return { bg: pressed ? c.well : c.surface, fg: c.ink, border: c.controlRule };
    case "ghost":
      return { bg: pressed ? c.signalDim : "transparent", fg: c.signal, border: null };
    case "danger":
      return { bg: c.err, fg: c.onDanger, border: null };
    case "nav":
      return { bg: c.nav, fg: c.onNav, border: null };
    default:
      return { bg: pressed ? c.signalStrong : c.signal, fg: c.onSignal, border: null };
  }
}

export function Button({ title, onPress, variant = "primary", size = "md", icon: Icon, iconRight: IconRight, loading, disabled, disabledReason, full, style, testID, haptic = "tap", accessibilityHint }: ButtonProps) {
  const t = useTheme();
  const press = usePressScale();
  const off = !!disabled || !!loading;
  const { bg, fg, border } = colors(t.c, variant, !!disabled, press.pressed);
  const small = size === "sm";
  const padX = small ? t.space.md : t.space.xl;
  const iconSize = small ? 16 : 18;
  const hasLeading = !!loading || !!Icon;
  const hasTrailing = !!IconRight && !loading;
  // `danger` and `nav` have no stronger step in the palette, so they dim; so does everything under reduced motion.
  const dims = press.pressed && (press.reduced || variant === "danger" || variant === "nav");

  return (
    <View style={[full && { alignSelf: "stretch" }, { gap: t.space.xs }, style]}>
      <AnimatedPressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint={disabled && disabledReason ? disabledReason : accessibilityHint}
        {...a11yState({ disabled: off, busy: !!loading })}
        disabled={off}
        // 36pt buttons borrow the rest of the 44pt target from their surroundings.
        hitSlop={small ? { top: t.space.xs, bottom: t.space.xs } : undefined}
        pressRetentionOffset={16}
        onPress={() => {
          fireHaptic(haptic);
          onPress?.();
        }}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={[
          {
            minHeight: HEIGHT[size],
            // optical: the icon side sits 2pt tighter than the text side
            paddingLeft: hasLeading ? padX - t.space.hair : padX,
            paddingRight: hasTrailing ? padX - t.space.hair : padX,
            borderRadius: t.radius.control,
            borderCurve: "continuous",
            backgroundColor: bg,
            borderWidth: border ? 1 : 0,
            borderColor: border ?? "transparent",
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "center",
            gap: small ? t.space.xs + t.space.hair : t.space.sm,
            opacity: dims ? 0.86 : 1,
          },
          press.scaleStyle,
        ]}>
        {loading ? <ActivityIndicator size="small" color={fg} /> : Icon ? <Icon size={iconSize} color={fg} strokeWidth={1.8} /> : null}
        <RNText numberOfLines={1} style={[t.type.button as TextStyle, { color: fg, flexShrink: 1 }]}>
          {title}
        </RNText>
        {hasTrailing && IconRight ? <IconRight size={iconSize} color={fg} strokeWidth={1.8} /> : null}
      </AnimatedPressable>
      {disabled && disabledReason ? (
        <Text variant="meta" tone="faint" align="center">
          {disabledReason}
        </Text>
      ) : null}
    </View>
  );
}
