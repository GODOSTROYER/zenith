"use client";
/**
 * Placeholder for the `add-service` panel (S7 service-flows). Params: category.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function AddServicePanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Add service" screens={["12"]} slice="S7 service-flows" params={params} />;
}
