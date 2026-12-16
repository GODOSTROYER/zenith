"use client";
/**
 * Placeholder for the `connection` panel (S6 service-inspector). Params: binding.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function ConnectionPanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Connection" screens={["13"]} slice="S6 service-inspector" params={params} />;
}
