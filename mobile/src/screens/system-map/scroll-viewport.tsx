import { ScrollView, View } from "react-native";

import { ListRefreshControl, usePullRefresh } from "@/components/ui";

import type { MapViewportProps } from "./viewport-types";

const noop = () => {};

/**
 * The map's viewport where gestures are not the way in: on the web (wheel and
 * scrollbar) and under a screen reader (which scrolls for the reader and needs
 * a real scroll view to do it). Plain vertical scroll; "Fit" scales the canvas
 * down to show the whole map.
 */
export function ScrollViewport({ contentWidth, contentHeight, width, view, fitScale, refreshing, onRefresh, children }: MapViewportProps) {
  const pull = usePullRefresh(onRefresh ?? noop, refreshing);
  const zoom = view === "fit" ? fitScale : 1;
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ height: contentHeight * zoom }}
      refreshControl={onRefresh ? <ListRefreshControl {...pull} /> : undefined}>
      <View style={{ position: "absolute", left: (width - contentWidth * zoom) / 2, top: 0, width: contentWidth, height: contentHeight, transformOrigin: "left top", transform: [{ scale: zoom }] }}>{children}</View>
    </ScrollView>
  );
}
