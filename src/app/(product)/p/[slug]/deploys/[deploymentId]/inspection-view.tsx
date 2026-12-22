"use client";

import { useId,useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, GitBranch, History, List, RotateCcw } from "lucide-react";
import type { Deployment } from "@/lib/domain/types";
import { PageLayout } from "@/components/flow/page-layout";
import {focusInspectionDestination,canInspectRecovery} from "@/components/deploy/run/inspection-intent";
import {releaseLinks} from "@/components/deploy/run/release-links";
import { DeploySteps } from "@/components/deploy/run/deploy-steps";
import { GimbalLink, LinkButton, OutcomeFooter, OutcomeHeader } from "@/components/deploy/run/outcome";
import type { ReleaseFacts } from "@/components/deploy/run/use-release-facts";
import { DeploymentLogPanel } from "@/components/deploy/run/deployment-log-panel";
import { SimulatedChip } from "@/components/screens/badges";
import { useProjectHref } from "@/components/shell/use-project-href";
import { Button } from "@/components/ui/button";
import { RecordedSource, useRecordedRelease } from "./release-details";
import { stopReason } from "@/lib/view/deploys-run";
import { ReleaseInspection } from "./release-inspection";
import type { RunLogLine } from "@/lib/view/deploys-narrate";
import {useRetryEligibility} from "@/lib/client/retry-eligibility";
import { RetryControl, RollbackControl, useGate,useRetryActionState } from "./controls";
import { OutcomeGrid } from "./result-view";
import { SANDBOX_RUN } from "./run-view";

interface InspectionProps {
  mode: "build-failed" | "details";
  deployment: Deployment;
  facts: ReleaseFacts;
  logs: RunLogLine[];
  openLogs?: boolean;
  openRecovery?: boolean;
  focusSummary?: boolean;
}

export function InspectionView({ mode, deployment: d, facts, logs, openLogs,openRecovery,focusSummary }: InspectionProps) {
  const href = useProjectHref();
  const [recovery, setRecovery] = useState(openRecovery===true&&canInspectRecovery(d,facts.environment));
  const [chosen, setChoice] = useState<"retry" | "restore" | null>(null);
  const [choiceKey, setChoiceKey] = useState<string>();
  const disclosureId=useId();
  const [showLogs, setShowLogs] = useState(openLogs === true);
  const [returnFocus, setReturnFocus] = useState(false);
  const recoveryTitle = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => { if (recovery) focusInspectionDestination(recoveryTitle.current); }, [recovery]);
  const source = useRecordedRelease(facts.projectId, mode === "build-failed" ? d.revisionId : undefined);
  const retryGate = useGate("deploy.retry", "editor", "Retry");
  const rollbackGate = useGate("deploy.rollback", "editor", "Restoring a revision");
  const reason = stopReason(d);
  const build = mode === "build-failed";
  const retrySource={deploymentId:d.id,environmentId:d.environmentId,projectId:facts.projectId,revisionId:d.revisionId};
  const retryEligibility=useRetryEligibility(retrySource,(build||recovery)&&d.status!=="succeeded");
  const retryProps={...retrySource,eligibility:retryEligibility,revisionNumber:facts.revisionNumber,gate:retryGate};
  const retry=useRetryActionState(retryProps);
  const choice=chosen==="retry" && (!retry.allowed||choiceKey!==retry.key) ? null : chosen;
  useLayoutEffect(()=>{if(chosen==="retry" && choice===null)setChoice(null);},[chosen,choice]);
  const failed = d.status === "failed";
  const title = recovery ? "Review recovery" : build ? "Build failed" : "Deployment details";
  const stillLive = facts.liveNumber !== null ? `${facts.envName} records revision ${facts.liveNumber}. Serving traffic is not verified here.` : "No current revision number is confirmed here.";
  const firstError = reason.step && logs.find(l => l.stepId === reason.step?.id && /error|failed|timeout|denied/i.test(l.line))?.line || reason.raw;
  const hasRestore = Boolean(d.previousRevisionId && facts.environment?.deployedRevisionId && (facts.isLiveNow || d.previousRevisionId === facts.environment.deployedRevisionId));
  const restoreDisabled = !hasRestore ? "No eligible earlier revision is confirmed for this attempt." : d.previousRevisionId === facts.environment?.deployedRevisionId ? "The environment already records the previous revision. Traffic is not verified here." : undefined;
  const titleLabel = facts.revisionNumber !== undefined ? `Revision ${facts.revisionNumber}` : "Revision";
  if (!build && !recovery) {
    return (
      <ReleaseInspection deployment={d} facts={facts} logs={logs} openLogs={openLogs} focusSummary={focusSummary} focusReview={returnFocus} onRecovery={() => {
        setReturnFocus(false);
        setChoice(null);
        setRecovery(true);
      }} />
    );
  }
  return (
    <PageLayout width="view">
      <OutcomeHeader tone={failed && !recovery ? "err" : d.status === "succeeded" && !recovery ? "ok" : "idle"} title={title} headingRef={recovery?recoveryTitle:undefined} headingId={recovery?"deployment-recovery":undefined}
        sentence={recovery ? `Review the available options. No changes are made by opening this page. ${stillLive}` : build ? `The build stopped before it could ship. ${stillLive}` : `${titleLabel} · ${facts.envName}. ${stillLive}`}
        badges={facts.envSimulated ? <SimulatedChip title={SANDBOX_RUN} /> : undefined} />
      {recovery ? <section className="max-w-2xl space-y-4">
        <h2 className="text-lg font-semibold">Choose an action</h2>
        {(d.status === "succeeded" ? ["restore"] as const : ["retry", "restore"] as const).map(kind => {
          const why=kind==="retry" ? (!retry.allowed&&retry.copy.detail) : (restoreDisabled||(!rollbackGate.allowed&&"An editor or admin must review a rollback."));
          const desc=disclosureId+kind;
          return <label key={kind} className={`flex items-center gap-3 rounded-card border p-4 ${why ? "" : "cursor-pointer"} ${choice===kind ? "border-signal bg-signal-dim" : "border-line bg-bg2"}`}>
            <input type="radio" name="recovery" disabled={!!why} aria-describedby={desc} checked={choice===kind&&!why}
              onChange={()=>{if(!why){setChoiceKey(retry.key);setChoice(kind);}}}/>
            <span><strong>{kind==="retry" ? "Retry this revision" : "Restore previous revision"}</strong>
              <span id={desc} className="block text-sm text-ink-mute">{why||(kind==="retry" ? "Start a separate local Sandbox run from the saved revision; every step runs again." : "Review the rollback plan before continuing.")}</span></span>
          </label>;
        })}
        {!retry.allowed && d.status!=="succeeded" && <LinkButton href={releaseLinks(facts.slug,d.environmentId,d.id).journal}>Open recorded run journal</LinkButton>}
      </section> : <OutcomeGrid card={<div className="space-y-5 rounded-card border border-line bg-bg2 p-5 sm:p-6">
        <div className="flex items-center gap-3"><GitBranch className="h-5 w-5" aria-hidden="true"/><div><p className="font-semibold">{facts.title}</p><p className="text-sm text-ink-mute">{titleLabel} · {facts.envName}</p></div></div>
        <section className="border-t border-line pt-4">
          <h2 className="mb-2 font-semibold">Source</h2>
          <RecordedSource {...source} />
        </section>
        <section className="border-t border-line pt-4">
          <h2 className="font-semibold text-err">{reason.step?.title || "Build error"}</h2>
          <pre className="mt-3 whitespace-pre-wrap break-words rounded-ctl bg-inset p-3 text-xs">{firstError || "No error line was recorded."}</pre>
        </section>
      </div>} steps={<DeploySteps deployment={d} variant="summary" rollback={facts.rollback} />} />}
      {showLogs && !recovery && <section id="deployment-log" aria-label="Deployment log" className="mt-5"><DeploymentLogPanel key={d.id} deploymentId={d.id} projectId={d.projectId} environmentId={d.environmentId} revisionId={d.revisionId} initialView="build" /></section>}
      <OutcomeFooter left={<>{recovery ? openRecovery ? <LinkButton href={releaseLinks(facts.slug,d.environmentId,d.id).returnToSummary} icon={<ArrowLeft/>}>Back to deployment details</LinkButton> : <Button onClick={()=>{setRecovery(false);setChoice(null);setReturnFocus(true);}} icon={<ArrowLeft/>}>Back to details</Button> : <LinkButton href={href("deploys", { env: d.environmentId })} icon={<ArrowLeft/>}>All deployments</LinkButton>}
      {!recovery && <GimbalLink href={href("",{env:d.environmentId,panel:"gimbal",ask:failed?"Why did this deployment stop?":"What changed in this deployment?",context:"deployment:"+d.id})}>{failed?"Why did it stop?":"What changed?"}</GimbalLink>}</>}
      right={recovery ? (choice === null ? null : choice === "retry" ? <RetryControl {...retryProps} envName={facts.envName} isProd={facts.isProd} /> : <RollbackControl environmentId={d.environmentId} projectId={facts.projectId} envName={facts.envName} isProd={facts.isProd} toRevisionId={d.previousRevisionId} toNumber={facts.previousNumber} gate={rollbackGate} unavailable={restoreDisabled}/>) :
        <><Button icon={<List/>} onClick={()=>setShowLogs(!showLogs)}>{showLogs?"Hide logs":build?"View build-step notes":"View logs"}</Button>{build ? <RetryControl {...retryProps} envName={facts.envName} isProd={facts.isProd} /> : <Button variant="primary" icon={failed?<RotateCcw/>:<History/>} onClick={()=>setRecovery(true)}>Review recovery</Button>}</>} />
    </PageLayout>
  );
}
