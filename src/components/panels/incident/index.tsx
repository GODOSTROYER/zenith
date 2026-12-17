"use client";

/** Incident details use only the alert actually recorded for this project and environment. */
import Link from "next/link";
import { ArrowRight, Bell, ChevronRight, LineChart, ListTree } from "lucide-react";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import type { PanelProps } from "@/components/panels/registry";
import { PanelBody, PanelFooter, PanelHeader, PanelSection } from "@/components/ui/panel";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { Callout } from "@/components/ui/callout";
import { SimulatedChip } from "@/components/screens/badges";
import { useProjectData } from "@/components/shell/project-context";
import { GimbalMark } from "@/components/marks/gimbal-mark";
import { useAlertEvent } from "@/lib/client/alerts";
import { exactAlert, recordedIncidentAssessment } from "@/lib/view/observed-operations";
import { allAlertsHref, incidentSinceLine, observeHref } from "@/lib/view/env-recovery-incident";
import { cx } from "@/lib/format";

const LINK_BUTTON = "inline-flex h-10 min-w-0 items-center justify-center gap-2 rounded-ctl border border-control-line bg-bg2 px-3 text-[14px] font-medium text-ink hover:border-line-strong hover:bg-inset";

/** The previous panel where there is one in this tab's history, else close. */
export function useBackOrClose(close: () => void): () => void { return close; }

export default function IncidentPanel({ params, close }: PanelProps) {
  const { open } = usePanelRoute();
  const back = useBackOrClose(close);
  const { project, selectedEnv, selectedEnvId } = useProjectData();
  const alertId = params.alert;
  const read = useAlertEvent(project.id, selectedEnvId, alertId);
  // A failed revalidation must not leave a previously loaded incident actionable.
  const cached = exactAlert(read.data?.event, { projectId: project.id, environmentId: selectedEnvId }, alertId);
  const event = read.error ? undefined : cached;
  const assessment = event ? recordedIncidentAssessment(event) : undefined;
  const alertsHref = allAlertsHref(project.slug, selectedEnvId);

  if (!event || !assessment) return <>
    <PanelHeader variant="task" title="Incident details" onBack={back} />
    <PanelBody>
      {alertId && selectedEnvId && !read.error && (read.loading || (!read.data && !read.error)) ? (
        <div className="space-y-3 py-5" aria-busy="true" aria-label="Loading incident">
          <Skeleton height={20} width="40%" /><Skeleton height={28} width="80%" /><Skeleton height={150} />
        </div>
      ) : (
        <div className="py-10 text-center">
          <p className="text-[15px] font-semibold text-ink">
            {!alertId ? "No incident chosen" : read.error && read.error.status !== 404 ? "Alert history unavailable" : "No matching alert"}
          </p>
          <p className="mt-1 text-[13.5px] text-ink-mute">{read.error && read.error.status !== 404 ? (cached ? "The last alert status is no longer verified. Retry to view the current record." : "The alert could not be verified. Retry or open all alerts.") : "Open a recorded alert for this environment to view its details."}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Link href={alertsHref} className={cx(LINK_BUTTON, "mt-5")}><Bell aria-hidden="true" className="h-4 w-4" />All alerts</Link>
            {read.error && read.error.status !== 404 && <Button className="mt-5" onClick={read.refresh}>Try again</Button>}
          </div>
        </div>
      )}
    </PanelBody>
  </>;

  const logs = new URL(observeHref(project.slug, "logs", undefined, selectedEnvId), "https://zenith.invalid");
  logs.searchParams.set("since", event.firedAt);
  return <>
    <PanelHeader variant="task" title="Incident details" onBack={back} />
    <PanelBody>
      <section aria-label="Incident" className="pt-5">
        <div className="flex min-w-0 items-center justify-between gap-3">
          <span className="text-[13.5px] text-ink-mute">Environment alert</span>
          <StatusBadge variant="pill" tone={event.resolvedAt ? "ok" : "warn"}>{event.resolvedAt ? "Closed" : "Ongoing"}</StatusBadge>
        </div>
        <h3 className="mt-3 break-words text-[22px] font-semibold leading-7 tracking-[-0.01em] text-ink">{event.summary}</h3>
        <p className="mt-1.5 text-[13.5px] text-ink-mute">{incidentSinceLine(event.firedAt, project.name, selectedEnv)}</p>
        {event.simulated && <div className="mt-2"><SimulatedChip title="This alert evaluated simulated or estimated data." /></div>}
      </section>

      <PanelSection className="pb-0">
        <Callout tone="info" compact>No service or user impact was recorded for this alert. Open the environment’s logs and metrics for more context.</Callout>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Link href={logs.pathname + logs.search} className={LINK_BUTTON}><ListTree aria-hidden="true" className="h-4 w-4" />View logs</Link>
          <Link href={observeHref(project.slug, "metrics", undefined, selectedEnvId)} className={LINK_BUTTON}><LineChart aria-hidden="true" className="h-4 w-4" />View metrics</Link>
        </div>
      </PanelSection>

      <section aria-labelledby="incident-assessment" className="mt-5 border-t border-line pt-5">
        <h3 id="incident-assessment" className="text-[15px] font-semibold text-ink">Recorded assessment</h3>
        <p className="mt-2 break-words text-[14px] leading-6 text-ink-mute">{assessment.summary}</p>
        {assessment.evidence !== assessment.summary && <p className="mt-2 break-words text-[13px] leading-5 text-ink-mute">{assessment.evidence}</p>}
        <Button variant="link" className="mt-3" icon={<GimbalMark size={18} />}
          onClick={() => open("gimbal", { ask: "Why did this alert fire?", context: `alert:${event.id}` })}>
          Ask Gimbal
        </Button>
      </section>
    </PanelBody>
    <PanelFooter start={<Link href={alertsHref} className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-signal-text hover:underline">
      <Bell aria-hidden="true" className="h-4 w-4" />All alerts<ChevronRight aria-hidden="true" className="h-4 w-4" />
    </Link>} primary={!event.resolvedAt && <Button variant="primary" size="lg" icon={<ArrowRight aria-hidden="true" className="h-4 w-4" />}
      onClick={() => open("recovery", { alert: event.id, source: "alert" })}>Review options</Button>} />
  </>;
}
