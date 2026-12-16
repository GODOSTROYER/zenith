"use client";
/**
 * Placeholder for the `backups` panel (S9 environments-recovery). Params: resource, view=list|schedule|restore|verify, backup.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function BackupsPanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Backups" screens={["51", "52", "53"]} slice="S9 environments-recovery" params={params} />;
}
