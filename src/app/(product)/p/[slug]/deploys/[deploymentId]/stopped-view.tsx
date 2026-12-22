"use client";
import { ArrowLeft } from "lucide-react";
import type { Deployment } from "@/lib/domain/types";
import { PageLayout } from "@/components/flow/page-layout";
import { useProjectHref } from "@/components/shell/use-project-href";
import { useShell } from "@/components/shell/shell-context";
import { useProjectData } from "@/components/shell/project-context";
import { releaseLinks } from "@/components/deploy/run/release-links";
import { RecoverySignal, RecoveryDisclosure } from "@/components/deploy/run/recovery-signal";
import { LinkButton } from "@/components/deploy/run/outcome";
import type { ReleaseFacts } from "@/components/deploy/run/use-release-facts";
import { deployPhases } from "@/lib/view/deploy-phases";
import { failedServiceId, stopReason } from "@/lib/view/deploys-run";
import { overviewAttemptEvidence } from "@/lib/view/overview-attempt-evidence";
import { overviewAttemptSteps, reviewRecordId } from "@/lib/view/overview-record-scope";
import { attemptRequestedTarget, currentConfiguredTarget, type RecordedDeploymentTarget } from "@/lib/view/recorded-deployment-target";
import { isDeploymentRehearsal } from "@/lib/view/deployment-result";
import { stoppedReleaseRecord, stoppedRetryReason } from "@/lib/view/deployment-recovery-copy";
import { manifestScopeLabel } from "@/lib/view/service-config-comparison";
import { useRetryEligibility } from "@/lib/client/retry-eligibility";
import { RetryControl, useGate } from "./controls";
import { StoppedRecoveryOptions } from "./stopped-recovery";

export interface StoppedViewProps {
  deployment: Deployment;
  facts: ReleaseFacts;
  /** the rolled-back page: same layout, its own title */
  variant?: "stopped" | "rolled-back";
}

/** Title, tone and sentence for a stop. Pure, exported for tests. */
export function stoppedCopy(
  deployment: Pick<Deployment, "status" | "steps" | "error">,
  facts: Pick<ReleaseFacts, "revisionNumber" | "previousNumber" | "liveNumber" | "envName" | "outcome">,
  variant: "stopped" | "rolled-back" = "stopped"
): { title: string; tone: "err" | "idle"; sentence: string } {
  const named = facts.revisionNumber !== undefined ? `Revision ${facts.revisionNumber}` : "This revision";
  const record = facts.liveNumber != null ? ` Zenith records Revision ${facts.liveNumber} for ${facts.envName}.` : "";
  if (variant === "rolled-back") return { title: "Rollback recorded", tone: "idle", sentence: `The journal records a rollback of ${named.toLowerCase()}.${record}` };
  if (deployment.status === "cancelled") return { title: "Deployment cancelled", tone: "idle", sentence: `The attempt was cancelled.${record}` };
  return { title: "Deployment stopped", tone: "err", sentence: `${named} ${stopReason(deployment).clause}.${record}` };
}

function targetLabel(target: RecordedDeploymentTarget, fallback: string): string {
  if (target.state !== "recorded") return fallback;
  return [target.label, target.provider.toLowerCase() === target.label.toLowerCase() ? undefined : target.provider, target.region].filter(Boolean).join(" · ");
}

/** The canonical attempt read has already established project, environment and
 * workspace. The current picker/manifest are never attributed to an old run. */
export function StoppedView({ deployment: raw, facts, variant = "stopped" }: StoppedViewProps) {
  const href = useProjectHref();
  const {boot} = useShell();
  const data = useProjectData();
  const deployment = overviewAttemptSteps(raw);
  const ws=boot?.workspace.id, env=deployment.environmentId, pid=facts.projectId, rid=deployment.revisionId, id=deployment.id;
  const retryGate=useGate("deploy.retry","editor","Retrying a deployment");
  const eligible = useRetryEligibility({projectId:pid,environmentId:env,deploymentId:id,revisionId:rid}, variant==="stopped");
  const variantStatus = variant === "rolled-back" ? "rolled_back" : deployment.status === "cancelled" ? "cancelled" : "failed";
  const envName=manifestScopeLabel(facts.environment?.name,"Selected environment");
  const entry=data.revisions.filter(r=>r.id===rid);
  const revision=entry.length===1&&Number.isSafeInteger(entry[0].number)&&entry[0].number>0 ? entry[0].number : undefined;
  const links=releaseLinks(facts.slug,env,id,revision);
  const record=stoppedReleaseRecord(deployment,facts.environment,{projectId:data.project.id,revisions:data.revisions});
  const evidence=overviewAttemptEvidence(deployment,record.state==="recorded"?"known":record.state==="no-release"?"none":"unavailable");
  const asked=attemptRequestedTarget(deployment,ws,pid,env);
  const configured=currentConfiguredTarget({workspaceId:ws,projectId:pid,environmentId:env,environment:facts.environment,connections:boot?.connections??[]});
  const localAttempt=asked.state==="recorded" && asked.provider==="Local sandbox" && isDeploymentRehearsal(deployment,"sandbox");
  const reason=stopReason(deployment);
  const failedId=reason.step?.status==="failed"?failedServiceId(reason.step,facts.manifest):undefined;
  const sid=failedId && facts.manifest.services.filter(s=>s.id===failedId).length===1 ? failedId : undefined;
  const scoped=Boolean(ws && data.project.workspaceId===ws && data.project.id===pid && deployment.projectId===pid && facts.environment?.projectId===pid && facts.environment?.id===env);
  const canReviewDraft=scoped && (boot?.role==="admin" || boot?.role==="editor");
  const delta=Number.isFinite(deployment.estCostDeltaUsd) ? deployment.estCostDeltaUsd : undefined;
  const price=data.changesets[env]?.projectedMonthlyUsd;
  const monthly=typeof price==="number" && Number.isFinite(price) && price>=0 ? price : undefined;
  const money=(value:number)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",maximumFractionDigits:2,minimumFractionDigits:0}).format(value);
  const resourceLink=reviewRecordId(env)&&facts.environment?.projectId===pid?"/platform/environments/"+encodeURIComponent(env)+"#resource-records":undefined;
  return <PageLayout width="view">
    <LinkButton href={href("deploys",{env,deployment:id})} icon={<ArrowLeft aria-hidden="true"/>}>Back to this attempt in history</LinkButton>
    <header className="mb-5 mt-4"><h1 className="app-page-title">{variant==="rolled-back"?"Recorded rollback":deployment.status==="cancelled"?"Cancelled deployment":"Stopped deployment"}<span className="sr-only"> in {envName}{revision!==undefined?", revision "+revision:""}</span></h1></header>
    <div className="space-y-4">
      <RecoverySignal status={variantStatus} revision={revision} phases={deployPhases(deployment,{rollback:facts.rollback})} environment={envName}
        recorded={record.number} rehearsal={localAttempt} attemptEvidence={evidence} journal={links.journal} separateEvidenceNav/>
      <StoppedRecoveryOptions revision={revision} environment={envName} attemptId={id}
        draftHref={canReviewDraft?href("",{env,panel:"review"}):undefined} inspectHref={links.details} journalHref={links.journal} resourcesHref={resourceLink}
        serviceHref={canReviewDraft&&reviewRecordId(sid)?href("",{env,panel:"service",service:sid,tab:"configuration"}):undefined}
        retry={variant==="stopped"?{state:eligible.state,reason:eligible.state==="blocked" && eligible.reason==="unsupported-target" && asked.state==="recorded" && asked.provider==="AWS" && canReviewDraft
          ? "Exact retry is local Sandbox only. AWS requires a new deployment plan." : stoppedRetryReason(eligible,revision),
          reload:eligible.state==="stale"||eligible.state==="unavailable"?eligible.recheck:undefined,
          control:eligible.state==="eligible"&&retryGate.allowed?<RetryControl deploymentId={id} projectId={pid} environmentId={env} envName={envName}
            revisionId={rid} revisionNumber={revision} isProd={facts.isProd} gate={retryGate} eligibility={eligible}/>:undefined}:undefined}
      />
      <RecoveryDisclosure label="Show attempt facts">
        <dl className="grid max-w-3xl gap-4 border-t border-line pt-4 sm:grid-cols-2">
          <div><dt className="font-medium text-ink">Requested for this attempt</dt><dd>{targetLabel(asked,"Target not recorded")}</dd></div>
          <div><dt className="font-medium text-ink">Configured now</dt><dd>{targetLabel(configured,"Current target unavailable")}</dd></div>
          <div><dt className="font-medium text-ink">Last recorded release</dt><dd>{record.label}</dd></div>
          <div><dt className="font-medium text-ink">Estimated change at request</dt><dd>{delta===undefined?"Not recorded":delta===0?"No priced change recorded":(delta>0?"+":"")+money(delta)+"/mo"}</dd></div>
          <div><dt className="font-medium text-ink">Current draft estimate</dt><dd>{monthly===undefined?"Not available":money(monthly)+"/mo"+(facts.costSimulated?" · simulated":"")}</dd></div>
        </dl>
        <p className="mt-3 text-xs">Resource records are timestamped environment observations, not proof this attempt created or cleaned up a resource. Estimates are not actual spend.</p>
      </RecoveryDisclosure>
    </div>
  </PageLayout>;
}
