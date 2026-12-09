import { GestureViewport } from "./gesture-viewport";
import { ScrollViewport } from "./scroll-viewport";
import { useScreenReader } from "./use-screen-reader";
import type { MapViewportProps } from "./viewport-types";

/**
 * The window onto the map. Touch screens get drag and pinch; the web and
 * screen-reader users get a plain scroll view, which is how each of them
 * already moves through a page.
 */
export function MapViewport(props: MapViewportProps) {
  const screenReader = useScreenReader();
  const plain = process.env.EXPO_OS === "web" || screenReader;
  return plain ? <ScrollViewport {...props} /> : <GestureViewport {...props} />;
}
