/**
 * The kit — the only source of UI primitives. Screens import from
 * `@/components/ui` and never hardcode a colour, size or spacing value.
 *
 * FOUNDATION STUB: prop contracts below are stable; the UI-kit work package
 * replaces these bodies with the finished components (split one per file,
 * re-exported from here). Existing props must keep working; adding optional
 * props is fine.
 */
import type { LucideIcon } from "lucide-react-native";
import { ChevronRight } from "lucide-react-native";
import { createContext, use, useState, type ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  Text as RNText,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextProps as RNTextProps,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import type { ZenithError } from "@/lib/client/contract";
import { useTheme, type Palette, type TextVariant } from "@/theme";

export type Tone = "ink" | "mute" | "faint" | "ghost" | "signal" | "ok" | "warn" | "err" | "info" | "nav" | "prod" | "onSignal" | "onSky" | "onSkyMute";
export type StatusTone = "ok" | "warn" | "err" | "info" | "signal" | "nav" | "prod" | "neutral";

const toneColor = (c: Palette, tone: Tone): string =>
  ({
    ink: c.ink,
    mute: c.inkMute,
    faint: c.inkFaint,
    ghost: c.inkGhost,
    signal: c.signal,
    ok: c.ok,
    warn: c.warn,
    err: c.err,
    info: c.info,
    nav: c.nav,
    prod: c.prod,
    onSignal: c.onSignal,
    onSky: c.onSky,
    onSkyMute: c.onSkyMute,
  })[tone];

/** Foreground + dim background for a status tone. */
export function useStatusColors(tone: StatusTone): { fg: string; bg: string } {
  const { c } = useTheme();
  switch (tone) {
    case "ok":
      return { fg: c.ok, bg: c.okDim };
    case "warn":
      return { fg: c.warn, bg: c.warnDim };
    case "prod":
      return { fg: c.prod, bg: c.warnDim };
    case "err":
      return { fg: c.err, bg: c.errDim };
    case "info":
      return { fg: c.info, bg: c.infoDim };
    case "signal":
      return { fg: c.signal, bg: c.signalDim };
    case "nav":
      return { fg: c.nav, bg: c.navDim };
    default:
      return { fg: c.inkMute, bg: c.press };
  }
}

/* ---------------------------------- Text ---------------------------------- */

export interface TextProps extends RNTextProps {
  variant?: TextVariant;
  tone?: Tone;
  align?: "left" | "center" | "right";
  /** tabular numerals — use for every metric, cost, count and id */
  tabular?: boolean;
}

export function Text({ variant = "body", tone = "ink", align, tabular, style, ...props }: TextProps) {
  const t = useTheme();
  return (
    <RNText
      {...props}
      style={[t.type[variant] as TextStyle, { color: toneColor(t.c, tone) }, align && { textAlign: align }, tabular && { fontVariant: ["tabular-nums"] }, style]}
    />
  );
}

/* --------------------------------- Screen --------------------------------- */

export interface ScreenProps {
  children: ReactNode;
  /** false for screens whose root is a list or a full-bleed canvas */
  scroll?: boolean;
  /** apply the screen gutter and section gap (default true) */
  padded?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** pinned below the scroll area, above the home indicator (primary actions) */
  footer?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
}

/** Page ground + safe-area-aware scroll container. Make it the first component of a route. */
export function Screen({ children, scroll = true, padded = true, refreshing, onRefresh, footer, contentStyle, style }: ScreenProps) {
  const t = useTheme();
  const content: StyleProp<ViewStyle> = [padded && { paddingHorizontal: t.space.gutter, paddingTop: t.space.lg, paddingBottom: t.space.xxxl, gap: t.space.xl }, contentStyle];
  return (
    <View style={[{ flex: 1, backgroundColor: t.c.ground }, style]}>
      {scroll ? (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={content}
          refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={t.c.inkMute} /> : undefined}>
          {children}
        </ScrollView>
      ) : (
        <View style={[{ flex: 1 }, content]}>{children}</View>
      )}
      {footer}
    </View>
  );
}

/** Pinned action bar for `Screen.footer`: chrome surface, top rule, safe-area padding. */
export function FooterBar({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ backgroundColor: t.c.chrome, borderTopWidth: 1, borderTopColor: t.c.rule, paddingHorizontal: t.space.gutter, paddingTop: t.space.md, paddingBottom: t.space.xl, gap: t.space.sm }}>
      {children}
    </View>
  );
}

/* --------------------------------- Button --------------------------------- */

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
}

export function Button({ title, onPress, variant = "primary", size = "md", icon: Icon, iconRight: IconRight, loading, disabled, disabledReason, full, style, testID }: ButtonProps) {
  const t = useTheme();
  const height = size === "sm" ? 36 : size === "lg" ? 54 : 46;
  const bg = { primary: t.c.signal, secondary: t.c.surface, ghost: "transparent", danger: t.c.err, nav: t.c.nav }[variant];
  const fg = { primary: t.c.onSignal, secondary: t.c.ink, ghost: t.c.signal, danger: t.c.onDanger, nav: t.c.onNav }[variant];
  const off = disabled || loading;
  return (
    <View style={[full && { alignSelf: "stretch" }, { gap: t.space.xs }, style]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityState={{ disabled: !!off, busy: !!loading }}
        disabled={off}
        onPress={onPress}
        style={({ pressed }) => ({
          height,
          paddingHorizontal: size === "sm" ? t.space.md : t.space.xl,
          borderRadius: t.radius.control,
          borderCurve: "continuous",
          backgroundColor: bg,
          borderWidth: variant === "secondary" ? 1 : 0,
          borderColor: t.c.controlRule,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: t.space.sm,
          opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
        })}>
        {loading ? <ActivityIndicator color={fg} /> : Icon ? <Icon size={18} color={fg} strokeWidth={1.8} /> : null}
        <RNText style={[t.type.button as TextStyle, { color: fg }]}>{title}</RNText>
        {IconRight && !loading ? <IconRight size={18} color={fg} strokeWidth={1.8} /> : null}
      </Pressable>
      {disabled && disabledReason ? (
        <Text variant="meta" tone="faint" align="center">
          {disabledReason}
        </Text>
      ) : null}
    </View>
  );
}

export interface IconButtonProps {
  icon: LucideIcon;
  /** required: icon-only controls need an accessible name */
  label: string;
  onPress?: () => void;
  tone?: Tone;
  /** filled round tile instead of a bare icon */
  filled?: boolean;
  disabled?: boolean;
  size?: number;
}

export function IconButton({ icon: Icon, label, onPress, tone = "ink", filled, disabled, size = 20 }: IconButtonProps) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={8}
      style={({ pressed }) => ({
        width: filled ? 40 : 32,
        height: filled ? 40 : 32,
        borderRadius: t.radius.pill,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: filled ? t.c.surface : "transparent",
        opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
      })}>
      <Icon size={size} color={toneColor(t.c, tone)} strokeWidth={1.8} />
    </Pressable>
  );
}

/** Lucide icon in a theme tone: `<Icon icon={Rocket} tone="mute" size={18} />`. */
export function Icon({ icon: Glyph, tone = "ink", size = 18, strokeWidth = 1.65 }: { icon: LucideIcon; tone?: Tone; size?: number; strokeWidth?: number }) {
  const t = useTheme();
  return <Glyph size={size} color={toneColor(t.c, tone)} strokeWidth={strokeWidth} />;
}

/** Round icon tile (the landing's "round-icon row" motif). */
export function IconTile({ icon: Glyph, tone = "neutral", size = 36 }: { icon: LucideIcon; tone?: StatusTone; size?: number }) {
  const { fg, bg } = useStatusColors(tone);
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center", backgroundColor: bg }}>
      <Glyph size={Math.round(size * 0.5)} color={fg} strokeWidth={1.8} />
    </View>
  );
}

/* -------------------------------- Surfaces -------------------------------- */

export interface SurfaceProps {
  children: ReactNode;
  /** surface = grouped section · overlay = detached · well = inset */
  level?: "surface" | "overlay" | "well";
  padded?: boolean;
  /** vermilion left rail: marks something proposed / not yet applied */
  proposed?: boolean;
  style?: StyleProp<ViewStyle>;
}

export function Surface({ children, level = "surface", padded = true, proposed, style }: SurfaceProps) {
  const t = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: t.c[level],
          borderRadius: t.radius.card,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: t.c.rule,
          overflow: "hidden",
        },
        padded && { padding: t.space.lg, gap: t.space.md },
        proposed && { borderLeftWidth: 3, borderLeftColor: t.c.signal },
        style,
      ]}>
      {children}
    </View>
  );
}

export function Divider({ inset = 0 }: { inset?: number }) {
  const t = useTheme();
  return <View style={{ height: 1, backgroundColor: t.c.rule, marginLeft: inset }} />;
}

export interface SectionProps {
  /** tracked caps label above the group */
  title?: string;
  action?: { label: string; onPress: () => void };
  /** quiet explanatory line under the group */
  footnote?: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** A labelled group. Sections separate with space and rules, not boxes. */
export function Section({ title, action, footnote, children, style }: SectionProps) {
  const t = useTheme();
  return (
    <View style={[{ gap: t.space.sm }, style]}>
      {title || action ? (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 24 }}>
          {title ? (
            <Text variant="label" tone="faint">
              {title}
            </Text>
          ) : (
            <View />
          )}
          {action ? (
            <Pressable accessibilityRole="button" onPress={action.onPress} hitSlop={12}>
              <Text variant="secondary" tone="signal">
                {action.label}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {children}
      {footnote ? (
        <Text variant="meta" tone="faint">
          {footnote}
        </Text>
      ) : null}
    </View>
  );
}

/** Surface whose children are `Row`s, separated by hairlines. */
export function RowGroup({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const items = (Array.isArray(children) ? children.flat() : [children]).filter(Boolean);
  return (
    <Surface padded={false} style={style}>
      {items.map((child, index) => (
        <View key={index}>
          {index > 0 ? <Divider inset={16} /> : null}
          {child}
        </View>
      ))}
    </Surface>
  );
}

export interface RowProps {
  title: string;
  subtitle?: string;
  /** right-aligned value text */
  value?: string;
  /** render `value` in mono (ids, revisions, costs) */
  mono?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress?: () => void;
  /** show a chevron (defaults to true when `onPress` is set) */
  chevron?: boolean;
  destructive?: boolean;
  disabled?: boolean;
  testID?: string;
}

export function Row({ title, subtitle, value, mono, leading, trailing, onPress, chevron, destructive, disabled, testID }: RowProps) {
  const t = useTheme();
  const showChevron = chevron ?? !!onPress;
  return (
    <Pressable
      testID={testID}
      accessibilityRole={onPress ? "button" : undefined}
      disabled={!onPress || disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 52,
        paddingHorizontal: t.space.lg,
        paddingVertical: t.space.md,
        flexDirection: "row",
        alignItems: "center",
        gap: t.space.md,
        backgroundColor: pressed ? t.c.press : "transparent",
        opacity: disabled ? 0.5 : 1,
      })}>
      {leading}
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="bodyStrong" tone={destructive ? "err" : "ink"} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="secondary" tone="mute" numberOfLines={2}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {value ? (
        <Text variant={mono ? "mono" : "secondary"} tone="mute" tabular selectable>
          {value}
        </Text>
      ) : null}
      {trailing}
      {showChevron ? <ChevronRight size={16} color={t.c.inkGhost} strokeWidth={2} /> : null}
    </Pressable>
  );
}

export function SwitchRow({ title, subtitle, value, onValueChange, disabled }: { title: string; subtitle?: string; value: boolean; onValueChange: (next: boolean) => void; disabled?: boolean }) {
  const t = useTheme();
  return <Row title={title} subtitle={subtitle} disabled={disabled} chevron={false} trailing={<Switch value={value} onValueChange={onValueChange} disabled={disabled} trackColor={{ true: t.c.signal, false: t.c.controlRule }} />} />;
}

/** Label/value line for facts (region, revision, id). Value is selectable. */
export function KeyValue({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: t.space.lg, paddingVertical: t.space.xs }}>
      <Text variant="secondary" tone="mute">
        {label}
      </Text>
      <Text variant={mono ? "mono" : "secondary"} tabular selectable style={{ flexShrink: 1, textAlign: "right" }}>
        {value}
      </Text>
    </View>
  );
}

/* ---------------------------------- Chips --------------------------------- */

export interface ChipProps {
  label: string;
  tone?: StatusTone;
  icon?: LucideIcon;
  mono?: boolean;
  /** outline only, no fill */
  outline?: boolean;
}

export function Chip({ label, tone = "neutral", icon: Glyph, mono, outline }: ChipProps) {
  const t = useTheme();
  const { fg, bg } = useStatusColors(tone);
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: 4,
        paddingHorizontal: t.space.sm,
        height: 22,
        borderRadius: t.radius.chip,
        borderCurve: "continuous",
        backgroundColor: outline ? "transparent" : bg,
        borderWidth: outline ? 1 : 0,
        borderColor: fg,
      }}>
      {Glyph ? <Glyph size={12} color={fg} strokeWidth={2} /> : null}
      <RNText style={[(mono ? t.type.monoSmall : t.type.meta) as TextStyle, { color: fg, fontFamily: mono ? t.font.monoMedium : t.font.uiSemi }]}>{label}</RNText>
    </View>
  );
}

/** Status dot. `pulse` only while something is genuinely in progress. */
export function StatusDot({ tone = "neutral", size = 8 }: { tone?: StatusTone; pulse?: boolean; size?: number }) {
  const { fg } = useStatusColors(tone);
  return <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: fg }} />;
}

/* --------------------------------- Inputs --------------------------------- */

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space.sm }}>
      <Text variant="label" tone="faint">
        {label}
      </Text>
      {children}
      {error ? (
        <Text variant="meta" tone="err" selectable>
          {error}
        </Text>
      ) : hint ? (
        <Text variant="meta" tone="faint">
          {hint}
        </Text>
      ) : null}
    </View>
  );
}

export interface InputProps extends TextInputProps {
  invalid?: boolean;
  mono?: boolean;
}

/** Inset control: darker than its surroundings, 16px text (no zoom on focus). */
export function Input({ invalid, mono, style, ...props }: InputProps) {
  const t = useTheme();
  return (
    <TextInput
      placeholderTextColor={t.c.inkGhost}
      selectionColor={t.c.signal}
      {...props}
      style={[
        {
          minHeight: 48,
          paddingHorizontal: t.space.lg,
          borderRadius: t.radius.control,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: invalid ? t.c.err : t.c.controlRule,
          backgroundColor: t.c.well,
          color: t.c.ink,
          fontFamily: mono ? t.font.mono : t.font.ui,
          fontSize: 16,
        },
        style,
      ]}
    />
  );
}

export interface SegmentedControlProps<T extends string> {
  options: { value: T; label: string }[];
  value: T;
  onChange: (next: T) => void;
  /** full width with equal segments (default true) */
  full?: boolean;
}

export function SegmentedControl<T extends string>({ options, value, onChange, full = true }: SegmentedControlProps<T>) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignSelf: full ? "stretch" : "flex-start", backgroundColor: t.c.well, borderRadius: t.radius.control, borderCurve: "continuous", padding: 3, gap: 2 }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={{
              flex: full ? 1 : undefined,
              minHeight: 34,
              paddingHorizontal: t.space.md,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: t.radius.control - 3,
              borderCurve: "continuous",
              backgroundColor: selected ? t.c.overlay : "transparent",
            }}>
            <Text variant="secondary" tone={selected ? "ink" : "mute"} style={{ fontFamily: selected ? t.font.uiSemi : t.font.ui }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/* --------------------------------- States --------------------------------- */

export function Skeleton({ width = "100%", height = 16, radius }: { width?: number | `${number}%`; height?: number; radius?: number }) {
  const t = useTheme();
  return <View style={{ width, height, borderRadius: radius ?? t.radius.chip, backgroundColor: t.c.press }} />;
}

/** Placeholder rows for a first load. Never show an empty state while loading. */
export function SkeletonRows({ count = 4 }: { count?: number }) {
  const t = useTheme();
  return (
    <Surface>
      {Array.from({ length: count }, (_, index) => (
        <View key={index} style={{ gap: t.space.sm, paddingVertical: t.space.xs }}>
          <Skeleton width="55%" />
          <Skeleton width="80%" height={12} />
        </View>
      ))}
    </Surface>
  );
}

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: string;
  body?: string;
  action?: { label: string; onPress: () => void };
}

export function EmptyState({ icon: Glyph, title, body, action }: EmptyStateProps) {
  const t = useTheme();
  return (
    <View style={{ alignItems: "center", gap: t.space.md, paddingVertical: t.space.xxxl, paddingHorizontal: t.space.xl }}>
      {Glyph ? <IconTile icon={Glyph} size={48} /> : null}
      <Text variant="heading" align="center">
        {title}
      </Text>
      {body ? (
        <Text variant="secondary" tone="mute" align="center">
          {body}
        </Text>
      ) : null}
      {action ? <Button title={action.label} onPress={action.onPress} variant="secondary" size="sm" /> : null}
    </View>
  );
}

/** An error with its fix. Errors name what to do next; never alarm styling for non-emergencies. */
export function ErrorNote({ error, onRetry, title }: { error: Error | ZenithError | null | undefined; onRetry?: () => void; title?: string }) {
  const t = useTheme();
  if (!error) return null;
  const fix = (error as ZenithError).fix;
  return (
    <Surface style={{ borderColor: t.c.err }}>
      <Text variant="bodyStrong" selectable>
        {title ?? "Something went wrong"}
      </Text>
      <Text variant="secondary" tone="mute" selectable>
        {error.message}
      </Text>
      {fix ? (
        <Text variant="secondary" selectable>
          {fix}
        </Text>
      ) : null}
      {onRetry ? <Button title="Try again" onPress={onRetry} variant="secondary" size="sm" /> : null}
    </Surface>
  );
}

/** Inline callout for context that is not an error (simulated data, estimates, preview providers). */
export function Callout({ tone = "info", title, body, icon: Glyph }: { tone?: StatusTone; title?: string; body: string; icon?: LucideIcon }) {
  const t = useTheme();
  const { fg, bg } = useStatusColors(tone);
  return (
    <View style={{ flexDirection: "row", gap: t.space.md, padding: t.space.lg, borderRadius: t.radius.card, borderCurve: "continuous", backgroundColor: bg }}>
      {Glyph ? <Glyph size={18} color={fg} strokeWidth={1.8} /> : null}
      <View style={{ flex: 1, gap: 2 }}>
        {title ? <Text variant="bodyStrong">{title}</Text> : null}
        <Text variant="secondary" tone="mute">
          {body}
        </Text>
      </View>
    </View>
  );
}

/* ---------------------------------- Toast --------------------------------- */

export interface ToastOptions {
  title: string;
  body?: string;
  tone?: StatusTone;
}

const ToastContext = createContext<{ show: (toast: ToastOptions) => void }>({ show: () => {} });

/** `const toast = useToast(); toast.show({ title: "Copied" })` — bottom, ~4s, one at a time. */
export function useToast() {
  return use(ToastContext);
}

/** Mounted once in the root layout. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useTheme();
  const [toast, setToast] = useState<ToastOptions | null>(null);
  const show = (next: ToastOptions) => {
    setToast(next);
    setTimeout(() => setToast((current) => (current === next ? null : current)), 4000);
  };
  return (
    <ToastContext value={{ show }}>
      {children}
      {toast ? (
        <View pointerEvents="none" style={{ position: "absolute", left: t.space.gutter, right: t.space.gutter, bottom: 96 }}>
          <View style={{ backgroundColor: t.c.overlay, borderRadius: t.radius.card, borderCurve: "continuous", borderWidth: 1, borderColor: t.c.rule, padding: t.space.lg, boxShadow: t.shadowOverlay }}>
            <Text variant="bodyStrong">{toast.title}</Text>
            {toast.body ? (
              <Text variant="secondary" tone="mute">
                {toast.body}
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </ToastContext>
  );
}

/* ------------------------------ More controls ----------------------------- */

/** Button-like pressable for custom content: scales to 0.97 on press. Rows should highlight instead. */
export function PressableScale({ children, onPress, onLongPress, disabled, style, accessibilityLabel, testID }: { children: ReactNode; onPress?: () => void; onLongPress?: () => void; disabled?: boolean; style?: StyleProp<ViewStyle>; accessibilityLabel?: string; testID?: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={accessibilityLabel} disabled={disabled} onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => [style, { opacity: disabled ? 0.5 : pressed ? 0.8 : 1 }]}>
      {children}
    </Pressable>
  );
}

/** A value worth copying (URL, id, connection string): label, selectable value, copy button with a toast. */
export function CopyField({ label, value, mono = true }: { label?: string; value: string; mono?: boolean }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space.xs }}>
      {label ? (
        <Text variant="label" tone="faint">
          {label}
        </Text>
      ) : null}
      <View style={{ backgroundColor: t.c.well, borderRadius: t.radius.control, borderCurve: "continuous", padding: t.space.md }}>
        <Text variant={mono ? "mono" : "body"} selectable>
          {value}
        </Text>
      </View>
    </View>
  );
}

/** − value + for small integers (replicas). */
export function Stepper({ value, min = 0, max = 10, step = 1, onChange, label }: { value: number; min?: number; max?: number; step?: number; onChange: (next: number) => void; label?: string }) {
  const t = useTheme();
  return (
    <View accessibilityLabel={label} style={{ flexDirection: "row", alignItems: "center", gap: t.space.md }}>
      <Button title="−" variant="secondary" size="sm" disabled={value <= min} onPress={() => onChange(Math.max(min, value - step))} />
      <Text variant="heading" tabular>
        {value}
      </Text>
      <Button title="+" variant="secondary" size="sm" disabled={value >= max} onPress={() => onChange(Math.min(max, value + step))} />
    </View>
  );
}

/** Title block at the top of a sheet route (sheets hide the navigation header). */
export function SheetHeader({ title, subtitle, onClose }: { title: string; subtitle?: string; onClose?: () => void }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: t.space.md, paddingHorizontal: t.space.gutter, paddingTop: t.space.xl, paddingBottom: t.space.md }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text variant="section">{title}</Text>
        {subtitle ? (
          <Text variant="secondary" tone="mute">
            {subtitle}
          </Text>
        ) : null}
      </View>
      {onClose ? <Button title="Done" variant="ghost" size="sm" onPress={onClose} /> : null}
    </View>
  );
}

/** Horizontally scrolling single-select filter chips. */
export function FilterChips<T extends string>({ options, value, onChange }: { options: { value: T; label: string; count?: number }[]; value: T; onChange: (next: T) => void }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: t.space.sm }}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onChange(option.value)}
            style={{ height: 34, paddingHorizontal: t.space.md, borderRadius: t.radius.pill, borderWidth: 1, borderColor: selected ? t.c.ink : t.c.controlRule, backgroundColor: selected ? t.c.ink : "transparent", alignItems: "center", justifyContent: "center" }}>
            <RNText style={[t.type.secondary as TextStyle, { color: selected ? t.c.ground : t.c.inkMute, fontFamily: t.font.uiSemi }]}>{option.count === undefined ? option.label : `${option.label} ${option.count}`}</RNText>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

/** Initials in a round tile. */
export function Avatar({ name, size = 36, tone = "neutral" }: { name: string; size?: number; tone?: StatusTone }) {
  const t = useTheme();
  const { fg, bg } = useStatusColors(tone);
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]?.toUpperCase()).join("");
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: "center", justifyContent: "center" }}>
      <RNText style={{ fontFamily: t.font.uiSemi, fontSize: size * 0.38, color: fg }}>{initials}</RNText>
    </View>
  );
}

/** Determinate progress, 0..1. */
export function ProgressBar({ value, tone = "signal", height = 4 }: { value: number; tone?: StatusTone; height?: number }) {
  const t = useTheme();
  const { fg } = useStatusColors(tone);
  return (
    <View style={{ height, borderRadius: height / 2, backgroundColor: t.c.well, overflow: "hidden" }}>
      <View style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%`, height, backgroundColor: fg }} />
    </View>
  );
}
