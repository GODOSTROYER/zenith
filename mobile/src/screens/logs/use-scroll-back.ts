import { useRef } from "react";
import type { ViewProps } from "react-native";

/** Finger travel, in points, before a touch counts as a scroll. */
const SLOP = 8;

/**
 * Props for the container around `LogView` that call `onScrollBack` when the
 * reader drags toward older lines.
 *
 * `LogView` scrolls itself and does not report its position, so this reads the
 * touches that pass through its container instead: a downward drag, or a
 * touch the native scroll view takes over before JS has seen it move (it
 * arrives here as a cancel). On web the same is read from the wheel.
 */
export function useScrollBack(onScrollBack: () => void): ViewProps {
  const start = useRef<number | null>(null);
  const last = useRef<number | null>(null);

  const props: ViewProps = {
    onTouchStart: (event) => {
      start.current = event.nativeEvent.pageY;
      last.current = null;
    },
    onTouchMove: (event) => {
      if (start.current === null) return;
      last.current = event.nativeEvent.pageY;
      if (last.current - start.current > SLOP) {
        start.current = null;
        onScrollBack();
      }
    },
    onTouchCancel: () => {
      if (start.current === null) return;
      const travelled = last.current === null ? 0 : last.current - start.current;
      start.current = null;
      // Not clearly a push toward newer lines, so the reader is taking the log over.
      if (travelled > -SLOP) onScrollBack();
    },
    onTouchEnd: () => {
      start.current = null;
    },
  };

  if (process.env.EXPO_OS !== "web") return props;
  // react-native-web forwards `onWheel` to the element; React Native's types do not know it.
  const onWheel = (event: { deltaY: number }) => {
    if (event.deltaY < 0) onScrollBack();
  };
  return { ...props, onWheel } as ViewProps;
}
