"use client";
/**
 * Placeholder for the `gimbal` panel (S10 guide-simulation-gimbal). Params: ask, context.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function GimbalPanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Gimbal" screens={["Ask Gimbal"]} slice="S10 guide-simulation-gimbal" params={params} />;
}
