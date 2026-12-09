import type { ReactNode } from "react";
import { View } from "react-native";

import { useTheme } from "@/theme";

/** none = the timeline ends here · rule = history · proposed = not yet deployed (the vermilion rail) */
export type RailKind = "none" | "rule" | "proposed";
/** hollow = recorded, running nowhere · live = running somewhere · prod = running in production · proposed = the working copy */
export type NodeKind = "hollow" | "live" | "prod" | "proposed";

/** The signature proposed rail is 3px (see .interface-design/system.md); history is a 2px rule. */
const PROPOSED_RAIL = 3;

export interface TimelineEntryProps {
  node: NodeKind;
  /** rail arriving from the entry above */
  above: RailKind;
  /** rail leaving toward the entry below */
  below: RailKind;
  children: ReactNode;
}

/** One stop on the revision timeline: a rail with a node, and the entry's content beside it. */
export function TimelineEntry({ node, above, below, children }: TimelineEntryProps) {
  const t = useTheme();
  const size = t.space.md;
  // Centre the node on the entry's first line (a heading-height revision tag under `space.md` of padding).
  const lead = t.space.md + (t.type.heading.lineHeight - size) / 2;

  const rail = (kind: RailKind) => ({
    width: kind === "proposed" ? PROPOSED_RAIL : t.space.hair,
    backgroundColor: kind === "proposed" ? t.c.signal : kind === "rule" ? t.c.rule : "transparent",
  });
  const fill = { hollow: t.c.ground, live: t.c.ink, prod: t.c.prod, proposed: t.c.ground }[node];
  const ring = { hollow: t.c.ruleStrong, live: t.c.ink, prod: t.c.prod, proposed: t.c.signal }[node];

  return (
    <View style={{ flexDirection: "row", gap: t.space.md }}>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: t.space.xl, alignItems: "center" }}>
        <View style={[rail(above), { height: lead }]} />
        <View style={{ width: size, height: size, borderRadius: t.radius.pill, borderWidth: t.space.hair, borderColor: ring, backgroundColor: fill }} />
        <View style={[rail(below), { flex: 1 }]} />
      </View>
      <View style={{ flex: 1, paddingTop: t.space.md, paddingBottom: t.space.xl, gap: t.space.sm }}>{children}</View>
    </View>
  );
}
