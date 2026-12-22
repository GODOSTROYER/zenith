"use client";
/**
 * The entity header of the service panel (11): mark, name, status badge,
 * mono address, "Domains ›", ✕, and the four underline tabs. Shared by every
 * tab so the header never jumps when the tab changes.
 */
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { addressStateLabel } from "@/lib/view/serving-address";
import { ServiceMark } from "@/components/marks";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { PanelHeader } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tabs } from "@/components/ui/tabs";
import { Tooltip } from "@/components/ui/tooltip";
import { INSPECTOR_TAB_LABEL, tabPatch, type InspectorTab } from "@/lib/view/service-inspector-panel";
import type { ServiceNodeContext } from "./use-service-node";

export function ServiceHeader({ ctx }: { ctx: ServiceNodeContext }) {
  const route = usePanelRoute();
  const { status, kind, address } = ctx;
  const simulatedNote = status.simulated ? "Simulated health — the Sandbox provider generated it; nothing was measured." : undefined;
  const badge = (
    <StatusBadge
      variant="soft"
      tone={status.tone}
      secondary={status.simulated ? "Simulated" : undefined}
      secondaryTone="idle"
    >
      {status.label}
    </StatusBadge>
  );
  return (
    <PanelHeader
      variant="entity"
      title={ctx.nodeName}
      mark={<ServiceMark kind={kind.mark} size={24} />}
      status={simulatedNote ? <Tooltip label={simulatedNote}>{badge}</Tooltip> : badge}
      subtitle={address?.addressState ? `${address.text} · ${addressStateLabel[address.addressState]}` : address?.text}
      action={
        ctx.nodeType === "service" ? (
          <Link
            href={route.hrefFor("domains", { service: ctx.nodeId })}
            scroll={false}
            className="inline-flex items-center gap-1 rounded-ctl hover:underline"
          >
            Domains
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        ) : undefined
      }
    >
      {ctx.tabs.length > 1 && (
        <Tabs
          spread
          items={ctx.tabs.map((t) => ({ value: t, label: INSPECTOR_TAB_LABEL[t] }))}
          value={ctx.tab}
          onChange={(t) => route.set(tabPatch(t as InspectorTab))}
        />
      )}
    </PanelHeader>
  );
}
