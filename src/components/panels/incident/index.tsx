"use client";
/**
 * Placeholder for the `incident` panel (S9 environments-recovery). Params: alert.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function IncidentPanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Incident" screens={["28"]} slice="S9 environments-recovery" params={params} />;
}
