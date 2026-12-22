"use client";
/**
 * The `service` canvas panel (S6): screens 11/20 Summary (37 is its failure
 * state), 17 Configuration, 18 Variables, 19 Scaling.
 *
 *   ?panel=service&service=<id>[&tab=configuration|variables|scaling]
 *   ?panel=service&resource=<id>[&tab=configuration]
 *
 * The host supplies the Panel shell, ✕/Esc, focus return, Suspense and the
 * error boundary; this renders the header and the selected tab. Each tab
 * renders its own PanelBody and PanelFooter (the footers differ per tab).
 */
import { PanelBody, PanelHeader } from "@/components/ui/panel";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import type { PanelProps } from "@/components/panels/registry";
import { ServiceHeader } from "./service-header";
import { useServiceNode } from "./use-service-node";
import { SummaryTab } from "./summary-tab";
import { ConfigurationTab } from "./configuration-tab";
import { VariablesTab } from "./variables-tab";
import { ScalingTab } from "./scaling-tab";

export default function ServicePanel({ params, close }: PanelProps) {
  const node = useServiceNode(params);

  if (node.at !== "ready") {
    const missing = node.at === "missing";
    return (
      <>
        <PanelHeader variant="task" title={missing ? "Not in this project" : "Service"} />
        <PanelBody className="pt-5">
          <EmptyState
            title={missing ? `There is no ${node.key} “${node.id}” in the working copy` : "No service selected"}
            body={
              missing
                ? "It may have been removed or renamed. Pick a node on the canvas to inspect it."
                : "Pick a service or resource on the canvas to inspect it."
            }
            action={
              <Button variant="quiet" onClick={close}>
                Close panel
              </Button>
            }
          />
        </PanelBody>
      </>
    );
  }

  const { ctx } = node;
  // A denied comparison of this exact scope is reason to withdraw the pane, not
  // an opportunity to display the previous principal's editable draft/metadata.
  if(ctx.tab==="variables" && ctx.configBaseline?.accessUnavailable) return <>
    <PanelHeader variant="task" title="Variables unavailable"/>
    <PanelBody className="pt-5"><EmptyState title="Access not confirmed" body="Reopen this project with access to its variables."
      action={<Button variant="quiet" onClick={close}>Close panel</Button>}/></PanelBody>
  </>;
  return (
    <>
      <ServiceHeader ctx={ctx} />
      {ctx.tab === "summary" && <SummaryTab key={ctx.nodeId+":"+ctx.env?.id} ctx={ctx} close={close} />}
      {ctx.tab === "configuration" && <ConfigurationTab ctx={ctx} close={close} />}
      {ctx.tab === "variables" && <VariablesTab key={ctx.configScopeKey ?? ctx.nodeId+":"+ctx.env?.id} ctx={ctx} close={close} />}
      {ctx.tab === "scaling" && <ScalingTab ctx={ctx} close={close} />}
    </>
  );
}
