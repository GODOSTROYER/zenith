"use client";
/**
 * Placeholder for the `environment-create` panel (S9 environments-recovery). Params: —.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function EnvironmentCreatePanel({ params }: PanelProps) {
  return <PanelPlaceholder title="New environment" screens={["25"]} slice="S9 environments-recovery" params={params} />;
}
