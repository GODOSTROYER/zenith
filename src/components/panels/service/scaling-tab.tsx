"use client";
/** Scaling tab of the service panel — placeholder, replaced by its worker. */
import { PanelBody } from "@/components/ui/panel";
import type { ServiceNodeContext } from "./use-service-node";

export function ScalingTab({ ctx }: { ctx: ServiceNodeContext; close: () => void }) {
  return (
    <PanelBody className="pt-5">
      <p className="text-[13.5px] text-ink-mute">Scaling for {ctx.nodeName} — in progress.</p>
    </PanelBody>
  );
}
