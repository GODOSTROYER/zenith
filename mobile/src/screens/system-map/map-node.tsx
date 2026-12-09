import { View } from "react-native";

import { HealthDot, NodeIcon } from "@/components/domain";
import { PressableScale, Text } from "@/components/ui";
import { useTheme } from "@/theme";

import { OWNERSHIP_LABEL, type MapNode } from "./graph-model";
import type { Rect } from "./layout";
import { MAX_FONT_SCALE, RAIL, TILE_ICON } from "./metrics";

export interface MapNodeTileProps {
  node: MapNode;
  /** where the layout put it, in canvas coordinates */
  rect: Rect;
  /** the inspector is open on this node */
  selected: boolean;
  onPress: () => void;
}

/**
 * One node of the system, as a tile. Solid tiles are operated by Zenith;
 * dashed, unfilled ones are only referenced or documented. A vermilion rail
 * means the node differs from what the selected environment runs.
 */
export function MapNodeTile({ node, rect, selected, onPress }: MapNodeTileProps) {
  const t = useTheme();
  const operated = node.ownership === "managed";
  const bound = node.connections.length > 0 ? `Bound to ${node.connections.join(", ")}. ` : "";

  const name = (
    <Text variant="bodyStrong" numberOfLines={1} ellipsizeMode={node.tier === "route" ? "middle" : "tail"} maxFontSizeMultiplier={MAX_FONT_SCALE}>
      {node.name}
    </Text>
  );
  const meta = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
      <Text variant="meta" tone="mute" numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE} style={{ flex: 1 }}>
        {node.meta}
      </Text>
      {node.figure ? (
        <Text variant="monoSmall" tone="mute" tabular numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE}>
          {node.figure}
        </Text>
      ) : null}
    </View>
  );

  return (
    <View style={{ position: "absolute", left: rect.x, top: rect.y, width: rect.width, height: rect.height }}>
      <PressableScale
        onPress={onPress}
        accessibilityLabel={node.label}
        accessibilityHint={`${bound}Opens the inspector.`}
        selected={selected}
        testID={`map-node-${node.id}`}
        style={{
          flex: 1,
          borderRadius: t.radius.control,
          borderCurve: "continuous",
          borderWidth: 1,
          borderStyle: operated ? "solid" : "dashed",
          borderColor: selected ? t.c.ink : operated ? t.c.rule : t.c.controlRule,
          backgroundColor: operated ? t.c.surface : t.c.ground,
          overflow: "hidden",
        }}>
        {node.change ? <View style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: RAIL, backgroundColor: t.c.signal }} /> : null}
        {node.tier === "route" ? (
          <View style={{ flex: 1, padding: t.space.md, gap: t.space.xs }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
              <NodeIcon kind={node.kind} size={TILE_ICON} />
              <View style={{ flex: 1 }}>{name}</View>
            </View>
            {meta}
          </View>
        ) : (
          <View style={{ flex: 1, padding: t.space.md, gap: t.space.sm }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: t.space.sm }}>
              <NodeIcon kind={node.kind} size={TILE_ICON} />
              <Text variant="meta" tone="faint" numberOfLines={1} maxFontSizeMultiplier={MAX_FONT_SCALE} style={{ flex: 1 }}>
                {operated ? "" : OWNERSHIP_LABEL[node.ownership]}
              </Text>
              {node.health ? <HealthDot state={node.health} /> : null}
            </View>
            <View style={{ gap: t.space.hair }}>
              {name}
              {meta}
            </View>
          </View>
        )}
      </PressableScale>
    </View>
  );
}
