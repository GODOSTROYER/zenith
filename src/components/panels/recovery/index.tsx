"use client";
/**
 * Placeholder for the `recovery` panel (S9 environments-recovery). Params: service.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function RecoveryPanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Recovery" screens={["29"]} slice="S9 environments-recovery" params={params} />;
}
