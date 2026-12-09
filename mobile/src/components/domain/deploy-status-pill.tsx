import type { LucideIcon } from "lucide-react-native";
import { Ban, CircleCheck, CircleX, Hourglass, Undo2 } from "lucide-react-native";
import { View } from "react-native";

import { StatusDot, Text, useStatusColors } from "@/components/ui";
import type { DeploymentStatus } from "@/lib/types";
import { useTheme } from "@/theme";

import { deployLabel, deployTone, isDeployInProgress, textTone } from "./status";

/** Settled statuses get a glyph; statuses still in flight get the pulsing dot instead. */
const SETTLED_ICON: Partial<Record<DeploymentStatus, LucideIcon>> = {
  awaiting_approval: Hourglass,
  succeeded: CircleCheck,
  failed: CircleX,
  rolled_back: Undo2,
  cancelled: Ban,
};

const HEIGHT = 22;
const GLYPH = 12;

/**
 * A deployment's status as a chip: glyph + label, never colour alone. The dot
 * pulses only while the engine is genuinely working (planning, applying,
 * verifying, rolling back).
 */
export function DeployStatusPill({ status }: { status: DeploymentStatus }) {
  const t = useTheme();
  const tone = deployTone(status);
  const { fg, bg } = useStatusColors(tone);
  const label = deployLabel(status);
  const Glyph = SETTLED_ICON[status];
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`Deployment: ${label}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        alignSelf: "flex-start",
        gap: t.space.xs,
        height: HEIGHT,
        paddingHorizontal: t.space.sm,
        borderRadius: t.radius.chip,
        borderCurve: "continuous",
        backgroundColor: bg,
      }}>
      {isDeployInProgress(status) ? (
        <View style={{ width: GLYPH, height: GLYPH, alignItems: "center", justifyContent: "center" }}>
          <StatusDot tone={tone} pulse size={6} />
        </View>
      ) : Glyph ? (
        <Glyph size={GLYPH} color={fg} strokeWidth={2} />
      ) : null}
      <Text variant="meta" tone={textTone(tone)} numberOfLines={1} style={{ fontFamily: t.font.uiSemi }}>
        {label}
      </Text>
    </View>
  );
}
