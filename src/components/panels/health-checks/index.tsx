"use client";
/**
 * Placeholder for the `health-checks` panel (S7 service-flows). Params: service.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function HealthChecksPanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Health checks" screens={["40"]} slice="S7 service-flows" params={params} />;
}
