/**
 * Drives Gimbal's pose on the UI thread and decides when it may move at all.
 *
 * One frame callback advances the pose model; React never re-renders for
 * motion. The loop runs only while the character is on a focused screen in a
 * foreground app, and it stops by itself once a steady state has landed.
 */
// expo-router's public `useIsFocused` throws outside a route. The character must also work
// in a layout or a header, so it reads the same context directly and treats "no route" as focused.
import { IsFocusedContext } from "expo-router/build/react-navigation/core/useIsFocused";
import { use, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { Easing, useFrameCallback, useReducedMotion, useSharedValue, withDelay, withSequence, withTiming, type FrameInfo, type SharedValue } from "react-native-reanimated";

import { ease } from "@/theme";

import { gimbalBlinkRestrained, gimbalMode, gimbalModeSettles, restSim, SETTLE_MS, stepSim, type GimbalSim } from "./gimbal-motion";
import type { GimbalPresentation } from "./gimbal-state";

export interface GimbalMotion {
  /** the live pose */
  sim: SharedValue<GimbalSim>;
  /** 0 open … 1 shut */
  blink: SharedValue<number>;
  /** 0 → 1 once, when a run becomes verified */
  ack: SharedValue<number>;
}

/** Display refresh above this is spent on nothing the eye can see at these speeds. */
const MIN_STEP = 1 / 95;
const ACK_MS = 1200;

function subscribeToAppState(notify: () => void) {
  const subscription = AppState.addEventListener("change", notify);
  return () => subscription.remove();
}
const appInFront = () => AppState.currentState !== "background" && AppState.currentState !== "inactive";
const appInFrontOnServer = () => true;

/** True while the character can actually be seen: its screen is focused and the app is in front. */
function useGimbalVisible(): boolean {
  const focused = use(IsFocusedContext) ?? true;
  const inFront = useSyncExternalStore(subscribeToAppState, appInFront, appInFrontOnServer);
  return focused && inFront;
}

const shut = () => withTiming(1, { duration: 90, easing: ease.out });
const reopen = () => withTiming(0, { duration: 180, easing: ease.out });

export function useGimbalMotion(state: GimbalPresentation, still: boolean, paused: boolean): GimbalMotion {
  const mode = gimbalMode(state);
  const reduced = useReducedMotion();
  const visible = useGimbalVisible();
  /** a static pose per state: no idle motion, no blink, no acknowledgement */
  const frozen = still || reduced;
  const running = !frozen && !paused && visible;

  const [seed] = useState(() => Math.random() * Math.PI * 2);
  const sim = useSharedValue<GimbalSim>(restSim(mode, seed));
  const target = useSharedValue(mode);
  const lag = useSharedValue(0);
  const blink = useSharedValue(0);
  const ack = useSharedValue(0);

  const advance = useCallback(
    (frame: FrameInfo) => {
      "worklet";
      const dt = lag.get() + Math.min((frame.timeSincePreviousFrame ?? 0) / 1000, 0.1);
      if (dt < MIN_STEP) {
        lag.set(dt);
        return;
      }
      lag.set(0);
      sim.set(stepSim(sim.get(), dt, target.get()));
    },
    [lag, sim, target],
  );
  const loop = useFrameCallback(advance, false);

  useEffect(() => {
    target.set(mode);
    if (!running) {
      loop.setActive(false);
      // Frozen shows the state's own pose. Merely paused keeps the pose it was caught in,
      // unless the state changed meanwhile — then it must not keep showing the old one.
      if (frozen || sim.get().mode !== mode) sim.set(restSim(mode, seed));
      return;
    }
    loop.setActive(true);
    if (!gimbalModeSettles(mode)) return;
    const landed = setTimeout(() => loop.setActive(false), SETTLE_MS);
    return () => clearTimeout(landed);
  }, [mode, running, frozen, seed, sim, target, loop]);

  // Personality: a blink of the aperture at irregular intervals, now and then a double.
  const restrained = gimbalBlinkRestrained(mode);
  useEffect(() => {
    if (!running) {
      if (frozen) blink.set(0);
      return;
    }
    let timer: ReturnType<typeof setTimeout>;
    const queue = () => {
      const wait = restrained ? 9000 + Math.random() * 8000 : 4200 + Math.random() * 6800;
      timer = setTimeout(() => {
        const twice = !restrained && Math.random() < 0.2;
        blink.set(twice ? withSequence(shut(), reopen(), withDelay(90, shut()), reopen()) : withSequence(shut(), reopen()));
        queue();
      }, wait);
    };
    queue();
    return () => clearTimeout(timer);
  }, [running, frozen, restrained, blink]);

  // Verified acknowledges once, at the moment a watched run becomes verified —
  // not on mount, and never for any other state.
  const previous = useRef<GimbalPresentation | null>(null);
  useEffect(() => {
    const before = previous.current;
    previous.current = state;
    if (state !== "verified") {
      ack.set(0);
      return;
    }
    if (before === null || before === "verified" || !running) return;
    ack.set(0);
    // A plain clock: the glow shapes it (the ring opens quickly, then fades at an even pace).
    ack.set(withTiming(1, { duration: ACK_MS, easing: Easing.linear }));
  }, [state, running, ack]);

  return { sim, blink, ack };
}
