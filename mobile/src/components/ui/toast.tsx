import type { LucideIcon } from "lucide-react-native";
import { Check, CircleAlert, Info, TriangleAlert } from "lucide-react-native";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import Animated, { css, useReducedMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

import { ease, useTheme } from "@/theme";

import { StatusDot } from "./status-dot";
import { Text } from "./text";
import { useStatusColors, type StatusTone } from "./tone";

export interface ToastOptions {
  title: string;
  body?: string;
  tone?: StatusTone;
  /** ms on screen (default 4000) */
  duration?: number;
}

interface ToastApi {
  show: (toast: ToastOptions) => void;
  hide: () => void;
}

const ToastContext = createContext<ToastApi>({ show: () => {}, hide: () => {} });

/** `const toast = useToast(); toast.show({ title: "Copied" })` — bottom, ~4s, one at a time. */
export function useToast() {
  return use(ToastContext);
}

const VISIBLE_MS = 4000;
const ENTER_MS = 240;
/** It leaves the way it came, a little faster: the arrival deserves the time, the departure does not. */
const EXIT_MS = 190;

/** Room for the tab bar under the toast, per platform (the bottom safe area is added on top). */
const TAB_BAR = process.env.EXPO_OS === "ios" ? 49 : process.env.EXPO_OS === "android" ? 80 : 72;

// Mounting and leaving with no gesture: Reanimated CSS animations, opacity + 8pt of travel.
const rise = css.keyframes({ from: { opacity: 0, transform: [{ translateY: 8 }] }, to: { opacity: 1, transform: [{ translateY: 0 }] } });
const sink = css.keyframes({ from: { opacity: 1, transform: [{ translateY: 0 }] }, to: { opacity: 0, transform: [{ translateY: 8 }] } });
// Reduced motion keeps the fade and drops the travel.
const fadeIn = css.keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });
const fadeOut = css.keyframes({ from: { opacity: 1 }, to: { opacity: 0 } });

const ICONS: Partial<Record<StatusTone, LucideIcon>> = { ok: Check, err: CircleAlert, warn: TriangleAlert, prod: TriangleAlert, info: Info };

interface Current {
  id: number;
  options: ToastOptions;
  leaving: boolean;
}

/**
 * Mounted once in the root layout. One toast at a time: a new one replaces the
 * current one. `bottomOffset` overrides the clearance kept above the bottom safe
 * area (default: the platform tab bar height).
 */
export function ToastProvider({ children, bottomOffset = TAB_BAR }: { children: ReactNode; bottomOffset?: number }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [current, setCurrent] = useState<Current | null>(null);
  const seq = useRef(0);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const clearTimers = useCallback(() => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  }, []);

  const dismiss = useCallback(
    (id: number) => {
      clearTimers();
      setCurrent((now) => (now && now.id === id ? { ...now, leaving: true } : now));
      timers.current.push(setTimeout(() => setCurrent((now) => (now && now.id === id ? null : now)), EXIT_MS));
    },
    [clearTimers],
  );

  const show = useCallback(
    (options: ToastOptions) => {
      clearTimers();
      const id = ++seq.current;
      setCurrent({ id, options, leaving: false });
      timers.current.push(setTimeout(() => dismiss(id), options.duration ?? VISIBLE_MS));
      // Android and web announce through the live region; VoiceOver needs telling.
      if (process.env.EXPO_OS === "ios") AccessibilityInfo.announceForAccessibility(options.body ? `${options.title}. ${options.body}` : options.title);
    },
    [clearTimers, dismiss],
  );

  const hide = useCallback(() => dismiss(seq.current), [dismiss]);

  useEffect(() => clearTimers, [clearTimers]);

  const api = useMemo<ToastApi>(() => ({ show, hide }), [show, hide]);

  const layer = current ? (
    // Only the toast's own band takes touches; everything around it stays live.
    <View style={{ position: "absolute", left: t.space.gutter, right: t.space.gutter, bottom: insets.bottom + bottomOffset + t.space.md, zIndex: 100, alignItems: "center", pointerEvents: "box-none" }}>
      <ToastCard key={current.id} options={current.options} leaving={current.leaving} onPress={() => dismiss(current.id)} />
    </View>
  ) : null;

  return (
    <ToastContext value={api}>
      {children}
      {/* iOS presents modals and sheets in their own layer above the root view; the overlay keeps the toast above them too. */}
      {layer && process.env.EXPO_OS === "ios" ? <FullWindowOverlay unstable_accessibilityContainerViewIsModal={false}>{layer}</FullWindowOverlay> : layer}
    </ToastContext>
  );
}

function ToastCard({ options, leaving, onPress }: { options: ToastOptions; leaving: boolean; onPress: () => void }) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const tone = options.tone ?? "neutral";
  const { fg } = useStatusColors(tone);
  const Glyph = ICONS[tone];
  const animationName = leaving ? (reduced ? fadeOut : sink) : reduced ? fadeIn : rise;
  return (
    <Animated.View style={{ alignSelf: "stretch", alignItems: "center", animationName, animationDuration: leaving ? EXIT_MS : ENTER_MS, animationTimingFunction: ease.cssOut, animationFillMode: "both" }}>
      <Pressable
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        accessibilityLabel={options.body ? `${options.title}. ${options.body}` : options.title}
        accessibilityHint="Dismisses the message"
        onPress={onPress}
        style={{
          alignSelf: "stretch",
          maxWidth: 480,
          width: "100%",
          flexDirection: "row",
          gap: t.space.md,
          paddingHorizontal: t.space.lg,
          paddingVertical: t.space.md,
          backgroundColor: t.c.overlay,
          borderRadius: t.radius.card,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: t.c.rule,
          boxShadow: t.shadowOverlay,
        }}>
        {tone !== "neutral" ? (
          // 21pt box = the title's line height, so the mark centres on the first line
          <View style={{ height: 21, justifyContent: "center" }}>{Glyph ? <Glyph size={18} color={fg} strokeWidth={1.8} /> : <StatusDot tone={tone} />}</View>
        ) : null}
        <View style={{ flex: 1, gap: t.space.hair }}>
          <Text variant="bodyStrong">{options.title}</Text>
          {options.body ? (
            <Text variant="secondary" tone="mute">
              {options.body}
            </Text>
          ) : null}
        </View>
      </Pressable>
    </Animated.View>
  );
}
