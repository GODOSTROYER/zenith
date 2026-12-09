import { RefreshControl, ScrollView, View } from "react-native";

import { useTheme } from "@/theme";

import type { MapViewportProps } from "./viewport-types";

/**
 * The map's viewport where gestures are not the way in: on the web (wheel and
 * scrollbar) and under a screen reader (which scrolls for the reader and needs
 * a real scroll view to do it). Plain vertical scroll; "Fit" scales the canvas
 * down to show the whole map.
 */
export function ScrollViewport({ contentWidth, contentHeight, width, view, fitScale, refreshing, onRefresh, children }: MapViewportProps) {
  const t = useTheme();
  const zoom = view === "fit" ? fitScale : 1;
  return (
    <ScrollView
      style={{ flex: 1 }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ height: contentHeight * zoom }}
      refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={t.c.inkMute} /> : undefined}>
      <View style={{ position: "absolute", left: (width - contentWidth * zoom) / 2, top: 0, width: contentWidth, height: contentHeight, transformOrigin: "left top", transform: [{ scale: zoom }] }}>{children}</View>
    </ScrollView>
  );
}
