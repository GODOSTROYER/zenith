"use client";
/**
 * Placeholder for the `review` panel (S7 service-flows). Params: —.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function ReviewPanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Review changes" screens={["14"]} slice="S7 service-flows" params={params} />;
}
