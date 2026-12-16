"use client";
/**
 * Placeholder for the `service-setup` panel (S7 service-flows). Params: item.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function ServiceSetupPanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Set up service" screens={["39"]} slice="S7 service-flows" params={params} />;
}
