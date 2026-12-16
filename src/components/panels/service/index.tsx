"use client";
/**
 * Placeholder for the `service` panel (S6 service-inspector). Params: service, tab=summary|configuration|variables|scaling.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function ServicePanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Service" screens={["11", "20", "17", "18", "19", "37"]} slice="S6 service-inspector" params={params} />;
}
