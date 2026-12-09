import { useEffect } from "react";
import { StyleSheet } from "react-native";
import Animated, { cancelAnimation, Easing, useAnimatedProps, useReducedMotion, useSharedValue, withRepeat, withTiming, type SharedValue } from "react-native-reanimated";
import Svg, { Circle, G, Line, Path } from "react-native-svg";

import { useTheme } from "@/theme";

import type { MapModel } from "./graph-model";
import type { MapLayout } from "./layout";

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** Drawing constants of the diagram: line weights, the target dot, the flow dash. */
const WEIGHT = 1.25;
const WEIGHT_EMPHASIS = 1.75;
const DOT = 2.5;
const DASH = 6;
const FLOW_MS = 700;
const DIMMED = 0.3;

interface Stroke {
  d: string;
  stroke: string;
  strokeWidth: number;
  strokeOpacity: number;
}

/** A binding whose target a deployment is working on: its dashes travel from source to target. */
function FlowingPath({ d, stroke, strokeWidth, strokeOpacity, flow }: Stroke & { flow: SharedValue<number> }) {
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: flow.get() }));
  return <AnimatedPath d={d} fill="none" stroke={stroke} strokeWidth={strokeWidth} strokeOpacity={strokeOpacity} strokeLinecap="round" strokeDasharray={[DASH, DASH]} animatedProps={animatedProps} />;
}

export interface MapEdgesProps {
  layout: MapLayout;
  model: MapModel;
  /** edges touching this node are emphasised, the rest recede */
  selectedId: string | null;
}

/**
 * The bindings, drawn under the tiles: one routed curve per binding with a dot
 * where it meets its target. Nothing here moves unless a deployment is applying
 * to a binding's target, and then only that binding does.
 */
export function MapEdges({ layout, model, selectedId }: MapEdgesProps) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const flow = useSharedValue(0);
  const moving = !reduced && model.edges.some((edge) => edge.live);

  useEffect(() => {
    if (!moving) return;
    // One dash period per loop, so the repeat is seamless. Negative offset runs toward the target.
    flow.set(withRepeat(withTiming(-2 * DASH, { duration: FLOW_MS, easing: Easing.linear }), -1, false));
    return () => {
      cancelAnimation(flow);
      flow.set(0);
    };
  }, [moving, flow]);

  const live = new Set(model.edges.filter((edge) => edge.live).map((edge) => edge.id));
  const touches = (edge: { from: string; to: string }) => edge.from === selectedId || edge.to === selectedId;
  // Emphasised edges are drawn last so they are never cut by a dimmed one.
  const ordered = selectedId ? [...layout.edges.filter((edge) => !touches(edge)), ...layout.edges.filter(touches)] : layout.edges;

  return (
    <Svg width={layout.width} height={layout.height} style={StyleSheet.absoluteFill} pointerEvents="none">
      {layout.tiers.map((band) => (
        <Line key={band.tier} x1={0} x2={layout.width} y1={band.y + band.height / 2} y2={band.y + band.height / 2} stroke={t.c.rule} strokeWidth={1} />
      ))}
      {ordered.map((edge) => {
        const emphasised = !!selectedId && touches(edge);
        const flowing = live.has(edge.id);
        const stroke: Stroke = {
          d: edge.d,
          stroke: flowing ? t.c.info : emphasised ? t.c.ink : t.c.ruleStrong,
          strokeWidth: emphasised ? WEIGHT_EMPHASIS : WEIGHT,
          strokeOpacity: selectedId && !emphasised ? DIMMED : 1,
        };
        return (
          <G key={edge.id}>
            {flowing && moving ? (
              <FlowingPath {...stroke} flow={flow} />
            ) : (
              <Path {...stroke} fill="none" strokeLinecap="round" strokeDasharray={flowing ? [DASH, DASH] : undefined} />
            )}
            <Circle cx={edge.end.x} cy={edge.end.y} r={DOT} fill={stroke.stroke} fillOpacity={stroke.strokeOpacity} />
          </G>
        );
      })}
    </Svg>
  );
}
