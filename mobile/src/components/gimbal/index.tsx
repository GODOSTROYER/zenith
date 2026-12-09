/**
 * Gimbal — the Navigator's character (moving rings around a warm core).
 * FOUNDATION STUB: prop contracts are stable; the Gimbal work package replaces the bodies.
 *
 * Exactly five workflow states come from typed application state, never from
 * assistant prose. Neutral lifecycle states must never borrow Verified's
 * success accent. Always pair the character with `GimbalStatus` (HTML-equivalent
 * label + icon) so meaning survives without motion or colour.
 */
import { View } from "react-native";

import { Chip, type StatusTone } from "@/components/ui";
import { titleCase } from "@/lib/format";
import type { GimbalNeutral, GimbalState, NavigatorRun } from "@/lib/types";
import { useTheme } from "@/theme";

export type GimbalPresentation = GimbalState | GimbalNeutral;

/** Maps a run to its presentation. `verified` only with passed, non-simulated provider verification. */
export function gimbalStateForRun(run: NavigatorRun | undefined): GimbalPresentation {
  if (!run) return "ready";
  if (run.status === "planning") return "planning";
  if (run.status === "awaiting_approval") return "awaiting_approval";
  if (run.status === "executing") return "applying";
  if (run.status === "failed") return "blocked";
  if (run.status === "cancelled") return "cancelled";
  if (run.verification?.status === "passed" && !run.verification.simulated) return "verified";
  if (run.verification?.simulated) return "simulation_complete";
  return run.steps.some((s) => s.status === "done") ? "completed" : "plan_complete";
}

export function gimbalTone(state: GimbalPresentation): StatusTone {
  return state === "planning" ? "nav" : state === "awaiting_approval" ? "warn" : state === "applying" ? "info" : state === "verified" ? "ok" : state === "blocked" ? "err" : "neutral";
}

export interface GimbalProps {
  state: GimbalPresentation;
  size?: number;
  /** static pose, no idle motion (also forced by reduced motion) */
  still?: boolean;
}

export function Gimbal({ size = 96 }: GimbalProps) {
  const t = useTheme();
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: t.c.nav }} />;
}

/** The status label + icon that always accompanies the character. */
export function GimbalStatus({ state }: { state: GimbalPresentation }) {
  return <Chip label={titleCase(state)} tone={gimbalTone(state)} />;
}
