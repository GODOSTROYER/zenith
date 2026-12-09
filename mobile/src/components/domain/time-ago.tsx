import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { Text } from "@/components/ui";
import { timeAgo } from "@/lib/format";

/**
 * One clock for every `TimeAgo` on screen: a single 30s interval while any is
 * mounted, so a list of fifty timestamps ticks together and costs one timer.
 * Returning to the foreground refreshes at once.
 */
const TICK_MS = 30_000;
const listeners = new Set<() => void>();
let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
let appState: { remove: () => void } | undefined;

function tick() {
  now = Date.now();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (timer === undefined) {
    now = Date.now();
    timer = setInterval(tick, TICK_MS);
    appState = AppState.addEventListener("change", (state) => {
      if (state === "active") tick();
    });
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
      appState?.remove();
      appState = undefined;
    }
  };
}

const getNow = () => now;

/** Relative time ("4m ago") that keeps itself current, re-rendering about every 30s. */
export function TimeAgo({ iso, tone = "faint", prefix }: { iso: string | undefined; tone?: "mute" | "faint"; /** "deployed" → "deployed 4m ago" */ prefix?: string }) {
  const at = useSyncExternalStore(subscribe, getNow, getNow);
  // A timestamp newer than the shared clock's last tick still reads "just now".
  const text = timeAgo(iso, iso ? Math.max(at, new Date(iso).getTime() || 0) : at);
  return (
    <Text variant="meta" tone={tone} tabular numberOfLines={1}>
      {prefix && iso ? `${prefix} ${text}` : text}
    </Text>
  );
}
