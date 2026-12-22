"use client";
/**
 * 07 Overview — what runs in the selected environment: the primary service's
 * runtime figures (when scoped telemetry is available), every service
 * and resource with its status, instances and estimated monthly cost, the
 * latest deployment and the latest cleared notice.
 *
 * Real: the deployed revision, status (simulated health), replicas, the
 * deployed cost breakdown, alerts, the latest deployment and its phases.
 * Stubs: `metrics.current` / `metrics.series` (the stat strip only).
 */
import Link from "next/link";
import { useMemo } from "react";
import { Activity, ChevronRight, UserRound } from "lucide-react";
import { PageLayout, TwoColumn } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import {isOverviewAttempt,isOverviewEnvironment,overviewAttemptSteps,overviewDisplayHost,overviewRevisionSnapshot,reviewRecordId} from "@/lib/view/overview-record-scope";
import {overviewAttemptEvidence,type OverviewRecordedState} from "@/lib/view/overview-attempt-evidence";
import {manifestScopeLabel} from "@/lib/view/service-config-comparison";
import { isDeploymentRehearsal } from "@/lib/view/deployment-result";
import { RecoverySignal } from "@/components/deploy/run/recovery-signal";
import { addressStateLabel } from "@/lib/view/serving-address";
import { useDashboardMetric } from "@/lib/client/dashboard-observability";
import { useProjectHref } from "@/components/shell/use-project-href";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import {useOverviewAlertRecords} from "@/lib/client/overview-alert-records";
import { useRunningSystem } from "@/lib/client/project-views-running";
import { deployedCostBreakdown } from "@/components/cost/running-cost-model";
import { deployPhases, deploymentOutcome } from "@/lib/view/deploy-phases";
import { formatMetric } from "@/lib/view/project-views-model";
import {
  monthlyLabel,
  overviewRows,
  primaryDomain,
  runningOutputs,
  sparkPoints,
  tileLabels,
} from "@/lib/view/project-views-overview";

import {
  LatestDeploymentCard,
  NoticeCard,
  OverviewNotDeployed,
  OverviewServicesTable,
  OverviewSkeleton,
  OverviewStatStrip,
  QuietLink,
  type OverviewTile,
} from "./overview-parts";

const TILE_KEYS = ["rps", "latency_p95", "cpu"] as const;

export function OverviewScreen() {
  const sys = useRunningSystem();
  const href = useProjectHref();
  const {projectId,slug,data}=sys;
  const env=data.project?.id===projectId && isOverviewEnvironment(sys.env,projectId)?sys.env:undefined;
  const running=env&&!sys.runningError?overviewRevisionSnapshot(sys.running,projectId,env.deployedRevisionId):undefined;
  const latestDeployment=env&&isOverviewAttempt(sys.latestDeployment,projectId,env.id)?sys.latestDeployment:undefined;
  const candidate=sys.recordedDeployment ?? latestDeployment;
  const recorded=env && isOverviewAttempt(candidate,projectId,env.id) && candidate.status==="succeeded" && candidate.revisionId===env.deployedRevisionId ? candidate:undefined;
  const stopped=latestDeployment?.status==="failed"||latestDeployment?.status==="cancelled";
  const alerts=useOverviewAlertRecords(env?projectId:undefined,env?.id);
  const outputs = runningOutputs(recorded, running?.id);
  const rehearsal = !!recorded && !!outputs && isDeploymentRehearsal(recorded, sys.provider.id);
  const manifest = running?.manifest;
  const primary = manifest ? primaryDomain(manifest, outputs, rehearsal) : null;
  const host = primary && overviewDisplayHost(primary.host);
  const domain = primary && host ? {host,state:primary.state} : null;
  const changeset = env ? data.changesets[env.id] : undefined;
  const breakdown = useMemo(
    () => (running ? deployedCostBreakdown(changeset, running.manifest) : undefined),
    [changeset, running]
  );
  const rows = useMemo(
    () => (manifest ? overviewRows(manifest, sys.nodes, { outputs, breakdown, rehearsal }) : []),
    [manifest, sys.nodes, outputs, breakdown, rehearsal]
  );
  const healthSimulated = Object.values(sys.statuses).some((s) => s.simulated);
  const notice = alerts.state==="evaluated"?alerts.notice:undefined;
  const monthly = monthlyLabel(changeset?.projectedMonthlyUsd);

  /* ------------------------------ header ------------------------------ */
  const counted=alerts.state==="evaluated"&&Number.isSafeInteger(alerts.openCount)&&alerts.openCount!>=0;
  const observedAt=alerts.evaluatedAt && Number.isFinite(Date.parse(alerts.evaluatedAt)) ? new Date(alerts.evaluatedAt) : undefined;
  const alertWords=counted ? `Monitoring alerts: ${alerts.openCount} open` :
    alerts.state==="checking"?"Checking alert records":alerts.state==="stale"?"Alert evaluation stale":alerts.state==="not-evaluated"?"No alert evaluation recorded":"Alert records unavailable";
  const alertLink = (
    <Link href={href("overview/alerts",{env:env?.id})}
      className={`inline-flex min-h-7 flex-wrap items-center gap-x-1.5 rounded-ctl underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-focus ${counted&&alerts.openCount!>0?"font-semibold text-warn":"hover:text-ink"}`}>
      <Activity aria-hidden="true" className="h-4 w-4"/><span>{alertWords}</span>
      {observedAt && (alerts.state==="stale" || counted) && <time dateTime={observedAt.toISOString()} className="border-s border-line ps-2 text-xs text-ink-mute">Evaluated {observedAt.toISOString().substring(0,16).replace("T"," ")} UTC</time>}
      {(counted || alerts.state==="stale") && alerts.inputKind==="simulated" && <span className="border-s border-line ps-2 text-xs text-ink-mute">Simulated rules</span>}
      {(counted || alerts.state==="stale") && alerts.inputKind==="mixed" && <span className="border-s border-line ps-2 text-xs text-ink-mute">Includes simulated rules</span>}
      <ChevronRight aria-hidden="true" className="h-3.5 w-3.5"/>
    </Link>
  );
  const domainStatus = domain && (
    <span className="inline-flex flex-wrap items-center gap-x-2">
      <span className="break-all font-mono text-ink">{domain.host}</span>
      <span className="text-[12px] text-ink-mute">{addressStateLabel[domain.state]}</span>
    </span>
  );
  const header = (
    <PageHeader
      title="Overview"
      meta={env ? [alertLink, !stopped && domainStatus] : undefined}
      actions={
        <>
          <QuietLink href="/workspace/team" icon={<UserRound aria-hidden="true" className="h-4 w-4" />} className="max-sm:hidden">
            Team access
          </QuietLink>
          <span className="flex items-center gap-1 sm:hidden">
            <Link
              href="/workspace/team"
              className="inline-flex h-9 items-center gap-1.5 rounded-ctl px-2 text-[14px] font-semibold text-ink hover:bg-inset"
            >
              <UserRound aria-hidden="true" className="h-4 w-4" />
              Team
            </Link>
            {monthly && (
              <Link
                href={`/usage/billing/${slug}`}
                className="inline-flex h-9 items-center gap-1 rounded-ctl px-2 text-[14px] font-semibold tabular-nums text-ink hover:bg-inset"
                aria-label={`Estimated ${monthly.replace("/mo", " per month")} — view costs`}
              >
                <span className="text-[12.5px] font-normal text-ink-mute">est.</span>
                {monthly}
                <ChevronRight aria-hidden="true" className="h-4 w-4 text-ink-mute" />
              </Link>
            )}
          </span>
        </>
      }
    />
  );

  return (
    <PageLayout width="view">
      {header}
      <OverviewBody sys={sys} env={env} running={running} latestDeployment={latestDeployment} recorded={recorded} address={stopped?domain:null} rows={rows}
        priced={Boolean(breakdown)} healthSimulated={healthSimulated} notice={notice} />
    </PageLayout>
  );
}

function OverviewBody({
  sys,env,running,latestDeployment,recorded,address,
  rows,
  priced,
  healthSimulated,
  notice,
}: {
  sys: ReturnType<typeof useRunningSystem>;
  env:ReturnType<typeof useRunningSystem>["env"];
  running:ReturnType<typeof useRunningSystem>["running"];
  latestDeployment:ReturnType<typeof useRunningSystem>["latestDeployment"];
  recorded:ReturnType<typeof useRunningSystem>["recordedDeployment"];
  address:ReturnType<typeof primaryDomain>;
  rows: ReturnType<typeof overviewRows>;
  priced: boolean;
  healthSimulated: boolean;
  notice: ReturnType<typeof useOverviewAlertRecords>["notice"];
}) {
  const href = useProjectHref();
  const {data}=sys;

  const subject=running ? sys.nodes.find(n=>n.id===sys.primaryServiceId) : undefined;
  const current = useDashboardMetric(env?.id, subject?.id, "1h", running?.id);

  const tiles: OverviewTile[] = subject ? TILE_KEYS.map((key) => {
    const labels = tileLabels(subject.name);
    const reading = current.signals?.[key];
    const raw = reading?.state === "fresh" ? reading.points.map((p) => p.v) : [];
    return {
      key,
      label: labels[key].desktop,
      phoneLabel: labels[key].phone,
      value: reading?.state === "fresh" && Number.isFinite(reading.value) ? formatMetric(key, reading.value) : "—",
      points: sparkPoints(raw),
      trend: raw.length > 1 ? `last hour, ${formatMetric(key, raw[0])} to ${formatMetric(key, raw[raw.length - 1])}` : undefined,
    };
  }) : [];

  if(!env)return <div className="rounded-card border border-line p-5"><p role="status" className="text-sm text-ink-mute">No environment selected for this overview.</p></div>;
  const deployment=latestDeployment?overviewAttemptSteps(latestDeployment):undefined;
  const matches=deployment?data.revisions.filter(r=>r.id===deployment.revisionId):[];
  const revision=matches.length===1 && Number.isSafeInteger(matches[0].number) && matches[0].number>=0?matches[0]:undefined;
  const outcome=deployment?deploymentOutcome(deployment,env):undefined;
  const stopped=deployment?.status==="failed" || deployment?.status==="cancelled";
  const recordedState:OverviewRecordedState=!env.deployedRevisionId?"none":running?"known":sys.runningLoading?"loading":"unavailable";
  const recovery=deployment && (deployment.status==="failed"||deployment.status==="cancelled") && <RecoverySignal
    attemptEvidence={overviewAttemptEvidence(deployment,recordedState)} phases={deployPhases(deployment)} status={deployment.status}
    revision={revision?.number} environment={manifestScopeLabel(env.name,"Selected environment")} production={env.class==="production"}
    recorded={running?.number ?? (recordedState==="none"?null:undefined)} recordedAddress={running&&address?{host:address.host,state:address.state}:undefined}
    journal={href(`deploys/${encodeURIComponent(deployment.id)}`,{env:env.id,view:"details",section:"log"})+"#deployment-log"}
    recordedHref={running&&recorded?href(`deploys/${encodeURIComponent(recorded.id)}`,{env:env.id,view:"details"}):undefined}
    rehearsal={isDeploymentRehearsal(deployment,sys.provider.id)}
    secondary={<Link href={href(`deploys/${encodeURIComponent(deployment.id)}`,{env:env.id})}
      aria-label={revision?`Inspect revision ${revision.number} attempt`:"Inspect this deployment attempt"}
      className="inline-flex min-h-8 items-center rounded-ctl text-[13px] font-medium text-ink underline underline-offset-4 hover:text-signal-text focus-visible:outline-2 focus-visible:outline-focus">
      Inspect this attempt</Link>}/>;
  // The run log belongs to the attempted deployment, not to the previous release's manifest or URL.
  if(!running){
    if(recovery)return <div className="space-y-4">{recovery}
      {recordedState==="unavailable" && reviewRecordId(env.deployedRevisionId) && ![401,403,404].includes(sys.runningError?.status??0) &&
        <Button variant="quiet" onClick={sys.retryRunning}>Reload recorded release</Button>}
    </div>;
    if(recordedState==="none")return <OverviewNotDeployed envName={manifestScopeLabel(env.name,"this environment")} deploysHref={href("deploys",{env:env.id})} canvasHref={href("",{env:env.id})}/>;
    if(recordedState==="loading")return <OverviewSkeleton/>;
    return <div className="space-y-3"><p role="status" className="text-sm text-ink">Recorded release unavailable.</p>
      {reviewRecordId(env.deployedRevisionId) && ![401,403,404].includes(sys.runningError?.status??0) && <Button variant="quiet" onClick={sys.retryRunning}>Reload recorded release</Button>}
    </div>;
  }
  const aside = (
    <div className="space-y-5">
      {!stopped && deployment && outcome && (
        <LatestDeploymentCard
          href={href(`deploys/${deployment.id}`)}
          revisionNumber={revision?.number}
          message={revision?.message ?? deployment.changeSummary}
          createdAt={deployment.createdAt}
          phases={deployPhases(deployment)}
          tone={outcome.tone}
          outcome={deployment.status === "succeeded" ? "Deployment succeeded" : outcome.title}
        />
      )}
      {notice && (
        <NoticeCard
          title={notice.title}
          body={notice.body}
          linkLabel="View alert"
          href={href("", { panel: "incident", alert: notice.id })}
          simulated={notice.simulated}
        />
      )}
    </div>
  );

  const main =
    rows.length === 0 ? (
      <div className="rounded-card border border-line">
        <EmptyState
          title={`No services recorded in revision ${running.number}`}
          body="Add a service on the canvas, then deploy it to this environment."
          action={<QuietLink href={href("")}>Open the canvas</QuietLink>}
        />
      </div>
    ) : (
      <OverviewServicesTable
        rows={rows}
        statuses={sys.statuses}
        rowHref={(id) => href("", { panel: "service", service: id })}
        simulated={healthSimulated}
        healthRead={sys.overviewHealthRead}
        priced={priced}
      />
    );

  return (
    <div className="space-y-10 sm:space-y-12">
      {recovery}
      {tiles.length > 0 && (stopped && !tiles.some(tile=>tile.value !== "—")
        ? <p className="text-[13px] text-ink-mute"><span className="font-medium text-ink">Runtime telemetry:</span>{" "}{current.state==="fresh"?"No current readings for this service.":current.note}</p>
        : <OverviewStatStrip tiles={tiles} sourceNote={current.note} loading={current.loading} />)}
      {stopped && !notice ? main : <TwoColumn main={main} aside={aside} asideWidth="md" asideLabel="Latest activity" />}
    </div>
  );
}
