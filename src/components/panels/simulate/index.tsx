"use client";
/**
 * Placeholder for the `simulate` panel (S10 guide-simulation-gimbal). Params: service, view=setup|running|results.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function SimulatePanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Simulate a change" screens={["60", "61", "62"]} slice="S10 guide-simulation-gimbal" params={params} />;
}
