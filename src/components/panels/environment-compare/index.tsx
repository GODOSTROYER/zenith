"use client";
/**
 * Placeholder for the `environment-compare` panel (S9 environments-recovery). Params: from, to.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function EnvironmentComparePanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Compare environments" screens={["26"]} slice="S9 environments-recovery" params={params} />;
}
