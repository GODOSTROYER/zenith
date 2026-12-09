import { View } from "react-native";

import { Text } from "@/components/ui";
import { useTheme } from "@/theme";

import type { MapModel } from "./graph-model";
import type { MapLayout, Tier } from "./layout";
import { MapEdges } from "./map-edges";
import { MapNodeTile } from "./map-node";
import { MAX_FONT_SCALE } from "./metrics";

const TIER_CAPTION: Record<Tier, string> = { route: "Routes", service: "Services", resource: "Resources" };

export interface MapCanvasProps {
  model: MapModel;
  layout: MapLayout;
  selectedId: string | null;
  onSelect: (nodeId: string) => void;
}

/**
 * The drawn map at its natural size: tier captions on their rules, the
 * bindings, one capability label per line into a node, and the tiles on top. Every
 * position comes from `layoutSystemMap`; nothing here decides where a thing goes.
 */
export function MapCanvas({ model, layout, selectedId, onSelect }: MapCanvasProps) {
  const t = useTheme();
  const edgeById = new Map(model.edges.map((edge) => [edge.id, edge]));

  return (
    <View style={{ width: layout.width, height: layout.height }}>
      <MapEdges layout={layout} model={model} selectedId={selectedId} />

      {layout.tiers.map((band) => (
        <View
          key={band.tier}
          accessibilityRole="header"
          style={{ position: "absolute", left: 0, top: band.y, height: band.height, paddingLeft: t.space.gutter, paddingRight: t.space.sm, justifyContent: "center", backgroundColor: t.c.ground }}>
          <Text variant="label" tone="faint" tabular numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE}>
            {`${TIER_CAPTION[band.tier]} ${band.count}`}
          </Text>
        </View>
      ))}

      {layout.labels.map((label) => {
        const bindings = label.edges.map((id) => edgeById.get(id)).filter((binding) => !!binding);
        const emphasised = bindings.some((binding) => binding.from === selectedId || binding.to === selectedId);
        const live = bindings.some((binding) => binding.live);
        return (
          <View
            key={label.id}
            pointerEvents="none"
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={{
              position: "absolute",
              left: label.x,
              top: label.y,
              width: label.width,
              height: label.height,
              alignItems: "center",
              justifyContent: "center",
              borderRadius: t.radius.chip,
              borderCurve: "continuous",
              backgroundColor: t.c.ground,
              opacity: selectedId && !emphasised ? 0.35 : 1,
            }}>
            <Text variant="monoSmall" tone={live ? "info" : emphasised ? "ink" : "mute"} numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE}>
              {label.text}
            </Text>
          </View>
        );
      })}

      {layout.nodes.map((rect) => {
        const node = model.byId[rect.id];
        return node ? <MapNodeTile key={rect.id} node={node} rect={rect} selected={rect.id === selectedId} onPress={() => onSelect(rect.id)} /> : null;
      })}
    </View>
  );
}
