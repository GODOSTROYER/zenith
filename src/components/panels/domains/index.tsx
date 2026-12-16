"use client";
/**
 * Placeholder for the `domains` panel (S7 service-flows). Params: service, view=overview|connect|status|custom, domain.
 * The owning slice replaces this file; keep the default export taking `PanelProps`.
 */
import { PanelPlaceholder } from "@/components/canvas/panel-placeholder";
import type { PanelProps } from "@/components/panels/registry";

export default function DomainsPanel({ params }: PanelProps) {
  return <PanelPlaceholder title="Domains" screens={["21", "22", "23", "41"]} slice="S7 service-flows" params={params} />;
}
