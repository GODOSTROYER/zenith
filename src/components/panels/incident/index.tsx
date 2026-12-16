"use client";
/**
 * 28 Incident details — `/p/<slug>?panel=incident&alert=<alertEventId>[&service=<nodeId>]`.
 *
 * The record is the real alert event when the project's feed has one with
 * this id; otherwise (the normal case today) it is the `incidents.get`
 * example, chipped. The chart, the impact sentence and Gimbal's assessment
 * have no source yet and always carry the example-data chip.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { ArrowRight, Bell, ChevronRight, LineChart, ListTree } from "lucide-react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import type { PanelProps } from "@/components/panels/registry";
import { PanelBody, PanelFooter, PanelHeader, PanelSection } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { ExampleDataChip } from "@/components/screens/example-data-chip";
import { useStubRead } from "@/components/screens/use-stub";
import { useProjectData } from "@/components/shell/project-context";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { ServiceMark } from "@/components/marks/service-mark";
import { useAlertHistory } from "@/lib/client/alerts";
import { incidents } from "@/lib/stubs/incidents";
import { serviceKind } from "@/lib/view/service-kind";
import {
  allAlertsHref,
  findAlertEvent,
  incidentNode,
  incidentSinceLine,
  incidentView,
  observeHref,
} from "@/lib/view/env-recovery-incident";
import { serviceLabel } from "@/lib/view/env-recovery-options";
import { cx } from "@/lib/format";
import { IncidentChart } from "./incident-chart";

const LINK_BUTTON =
  "inline-flex h-10 min-w-0 items-center justify-center gap-2 rounded-ctl border border-control-line bg-bg2 px-4 text-[14px] font-medium text-ink hover:border-line-strong hover:bg-inset";

/** ← : the previous panel when there is one in this tab's history, else close. */
export function useBackOrClose(close: () => void): () => void {
  const router = useRouter();
  return () => {
    if (typeof window !== "undefined" && window.history.length > 1) router.back();
    else close();
  };
}

export default function IncidentPanel({ params, close }: PanelProps) {
  const { open } = usePanelRoute();
  const back = useBackOrClose(close);
  const { project, selectedEnv, selectedEnvId } = useProjectData();
  const alertId = params.alert;
  const manifest = project.workingManifest;

  const history = useAlertHistory(alertId ? project.id : null, undefined, 200);
  const event = findAlertEvent(history.data?.events, alertId);

  const paramNode = incidentNode(manifest, params.service);
  const stub = useStubRead(incidents.get, alertId ?? "", {
    environmentId: selectedEnvId,
    ...(paramNode ? { serviceId: paramNode.node.id, serviceName: paramNode.node.name } : {}),
  });
  const target = paramNode ?? incidentNode(manifest, undefined, stub.data?.serviceId);
  const view = useMemo(
    () => (alertId ? incidentView(alertId, event, stub.data) : undefined),
    [alertId, event, stub.data]
  );
  const assessment = useStubRead(incidents.assess, alertId ?? "", {
    ...(target ? { serviceId: target.node.id } : {}),
    ...(target?.type === "service" ? { replicas: target.node.replicas } : {}),
  });

  const header = (
    <PanelHeader variant="task" title="Incident details" onBack={back} />
  );

  if (!alertId)
    return (
      <>
        {header}
        <PanelBody>
          <div className="py-10 text-center">
            <p className="text-[15px] font-semibold text-ink">No incident chosen</p>
            <p className="mt-1 text-[13.5px] text-ink-mute">Open an incident from the alerts list or a service on the canvas.</p>
            <Link href={allAlertsHref(project.slug, selectedEnvId)} className={cx(LINK_BUTTON, "mt-5")}>
              <Bell aria-hidden="true" className="h-4 w-4" />
              All alerts
            </Link>
          </div>
        </PanelBody>
      </>
    );

  const loading = !view || (history.loading && !history.data);
  const name = target?.node.name;
  const kind = target ? serviceKind(target.node, manifest) : undefined;

  return (
    <>
      {header}
      <PanelBody>
        {loading ? (
          <div className="space-y-3 py-5" aria-busy="true" aria-label="Loading incident">
            <Skeleton height={20} width="40%" />
            <Skeleton height={28} width="80%" />
            <Skeleton height={16} width="60%" />
            <Skeleton height={160} />
          </div>
        ) : (
          <>
            <section aria-label="Incident" className="pt-5">
              <div className="flex min-w-0 items-center justify-between gap-3">
                {target && kind ? (
                  <span className="flex min-w-0 items-center gap-2.5">
                    <ServiceMark kind={kind.mark} size={22} />
                    <span className="truncate text-[17px] font-medium text-ink">{target.node.name}</span>
                  </span>
                ) : (
                  <span className="text-[13.5px] text-ink-mute">No service named</span>
                )}
                <StatusBadge variant="pill" tone={view.status === "ongoing" ? "warn" : "ok"}>
                  {view.status === "ongoing" ? "Ongoing" : "Resolved"}
                </StatusBadge>
              </div>
              <h3 className="mt-3 text-[22px] font-semibold leading-7 tracking-[-0.01em] text-ink">{view.title}</h3>
              <p className="mt-1.5 text-[13.5px] text-ink-mute">
                {incidentSinceLine(view.since, project.name, selectedEnv)}
              </p>
              {view.impact && <p className="mt-3 text-[14px] text-ink">{view.impact}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {view.source === "example" ? (
                  <ExampleDataChip stubId="incidents.get" />
                ) : (
                  <>
                    {view.simulated && <Chip tone="neutral">Simulated</Chip>}
                    {view.impact && <ExampleDataChip stubId="incidents.get" label="Impact sentence is example text — alerts don't describe impact yet" />}
                  </>
                )}
              </div>
              {view.source === "alert" && view.detail && (
                <p className="mt-2 text-[13px] text-ink-mute">{view.detail}</p>
              )}
            </section>

            {target ? (
              <PanelSection className="pb-0">
                <IncidentChart environmentId={selectedEnvId} nodeId={target.node.id} nodeName={target.node.name} />
                <div className="mt-4 grid grid-cols-2 gap-3">
                  <Link href={observeHref(project.slug, "logs", target.node.id, selectedEnvId)} className={LINK_BUTTON}>
                    <ListTree aria-hidden="true" className="h-4 w-4" />
                    View logs
                  </Link>
                  <Link href={observeHref(project.slug, "metrics", target.node.id, selectedEnvId)} className={LINK_BUTTON}>
                    <LineChart aria-hidden="true" className="h-4 w-4" />
                    View metrics
                  </Link>
                </div>
              </PanelSection>
            ) : (
              <Callout tone="info" compact className="mt-5">
                This alert does not name a service, so there is no chart to show. Open the alert list to see its rule.
              </Callout>
            )}

            <section aria-labelledby="incident-assessment" className="mt-5 border-t border-line pt-5">
              <button
                type="button"
                onClick={() =>
                  open("gimbal", {
                    ask: `Why is ${name ? serviceLabel(name) : "this service"} slow?`,
                    context: `incident:${alertId}`,
                  })
                }
                className="flex w-full min-w-0 items-center justify-between gap-3 rounded-ctl text-left hover:text-signal-text"
              >
                <span id="incident-assessment" className="flex min-w-0 items-center gap-2.5 text-[15px] font-semibold text-ink">
                  <GimbalMark size={20} />
                  Gimbal’s assessment
                </span>
                <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-ink-mute" />
              </button>
              {assessment.data ? (
                <>
                  <p className="mt-2 text-[14px] leading-6 text-ink-mute">{assessment.data.summary}</p>
                  <ExampleDataChip stubId="incidents.assess" className="mt-2" />
                </>
              ) : (
                <Skeleton height={40} className="mt-2" />
              )}
            </section>
          </>
        )}
      </PanelBody>
      <PanelFooter
        start={
          <Link
            href={allAlertsHref(project.slug, selectedEnvId)}
            className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-signal-text hover:underline"
          >
            <Bell aria-hidden="true" className="h-4 w-4" />
            All alerts
            <ChevronRight aria-hidden="true" className="h-4 w-4" />
          </Link>
        }
        primary={
          <Button
            variant="primary"
            size="lg"
            className="min-w-[11rem]"
            icon={<ArrowRight aria-hidden="true" className="h-4 w-4" />}
            onClick={() => open("recovery", { ...(target ? { service: target.node.id } : {}), alert: alertId })}
          >
            Review fix
          </Button>
        }
      />
    </>
  );
}
