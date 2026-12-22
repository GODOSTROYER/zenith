"use client";
/**
 * `/p/[slug]/deploys/[deploymentId]` — one deployment, whatever state it is in.
 *
 * The run hook keeps the record live (stream + poll); `chooseDeploymentView`
 * picks the layout, so the same page moves from 15 to 16 / 16b by itself the
 * moment the stream reports a terminal status. A deployment of an environment
 * other than the one the shell has selected is shown as it is — every fact on
 * the page reads the deployment's own environment.
 */
import { useSearchParams } from "next/navigation";
import {useLayoutEffect,useRef} from "react";
import {canInspectRecovery,focusInspectionDestination,inspectionIntent} from "@/components/deploy/run/inspection-intent";
import {releaseLinks} from "@/components/deploy/run/release-links";
import { ArrowLeft } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageLayout } from "@/components/flow/page-layout";
import { useProjectHref } from "@/components/shell/use-project-href";
import { LinkButton } from "@/components/deploy/run/outcome";
import { useDeploymentRun, type DeploymentRunScope } from "@/components/deploy/run/use-deployment-run";
import { useShell } from "@/components/shell/shell-context";
import { useProjectDataOptional } from "@/components/shell/project-context";
import { reviewRecordId } from "@/lib/view/overview-record-scope";
import { useReleaseFacts } from "@/components/deploy/run/use-release-facts";
import { chooseDeploymentView } from "@/lib/view/deploys-run";
import { ApprovalView } from "./approval-view";
import { ResultView } from "./result-view";
import { CompactRunView, RunView } from "./run-view";
import { InspectionView } from "./inspection-view";
import {ExplicitReleaseView} from "@/components/deploy/run/explicit-release-view";
import { HeldReleaseView } from "./held-release-view";
import { StoppedView } from "./stopped-view";

function LoadingState() {
  return (
    <PageLayout width="view">
      <div aria-busy="true" aria-label="Loading deployment">
        <Skeleton height={36} width="min(420px, 80%)" />
        <Skeleton className="mt-4" height={18} width="min(280px, 60%)" />
        <div className="mt-14 grid grid-cols-1 gap-10 lg:grid-cols-[390px_minmax(0,1fr)] lg:gap-[62px]">
          <div className="space-y-6">
            <Skeleton height={22} width={180} />
            <Skeleton height={56} />
            <Skeleton height={56} />
            <Skeleton height={56} />
          </div>
          <Skeleton height={340} />
        </div>
      </div>
    </PageLayout>
  );
}

function MissingState({error,onRetry,requested=false}:{error:unknown;onRetry:()=>void;requested?:boolean}){
  const href = useProjectHref();const heading=useRef<HTMLHeadingElement>(null);
  useLayoutEffect(()=>{if(requested)focusInspectionDestination(heading.current);},[requested]);
  const status = (error as { status?: number } | undefined)?.status;
  const notFound = status === 404 || status === 403 || status === 401;
  return (
    <PageLayout width="narrow">
      <h1 id="deployment-unavailable" tabIndex={-1} ref={heading} className="rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus text-[24px] font-semibold leading-tight text-ink sm:text-[32px]">
        {notFound ? "Deployment not found" : "This deployment didn't load"}
      </h1>
      <p className="mt-3 text-[15px] leading-6 text-ink-mute">
        {notFound
          ? "There is no deployment with this id in this workspace. It may belong to another workspace, or the link is incomplete."
          : "Zenith couldn't read this deployment just now. Nothing about it has changed."}
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <LinkButton href={href("deploys")} icon={<ArrowLeft />}>
          Back to Deploys
        </LinkButton>
        {!notFound && (
          <button
            type="button"
            onClick={onRetry}
            className="ui-button inline-flex h-11 items-center rounded-ctl px-4 text-[14px] font-medium text-ink-mute hover:bg-inset hover:text-ink"
          >
            Try again
          </button>
        )}
      </div>
    </PageLayout>
  );
}

function UnavailableRecovery({href}:{href:string}){
  const heading=useRef<HTMLHeadingElement>(null);useLayoutEffect(()=>{focusInspectionDestination(heading.current);},[]);
  return <PageLayout width="narrow"><h1 id="deployment-recovery" tabIndex={-1} ref={heading} className="text-2xl font-semibold">Recovery review unavailable</h1>
    <p className="mt-2 text-sm text-ink-mute">There are no recovery options for this attempt in its current recorded state.</p>
    <LinkButton href={href} className="mt-4" icon={<ArrowLeft aria-hidden="true"/>}>Back to deployment details</LinkButton></PageLayout>;
}

export function DeploymentPage({ deploymentId }: { deploymentId: string }) {
  const params = useSearchParams();
  const { boot,error:bootError,loading:bootLoading } = useShell();
  const current = useProjectDataOptional();
  const principalId = boot?.user?.id ?? (boot?.auth?.configured === false ? "local" : undefined);
  const workspaceId = boot?.workspace.id;
  const projectId = current?.project.id;
  const envs=params.getAll("env"), views=params.getAll("view"), sections=params.getAll("section");
  const explicitEnv=envs[0]??null, requested=sections.length>0;
  const environmentIds=(current?.environments??[]).filter(e=>e.projectId===projectId&&reviewRecordId(e.id)).map(e=>e.id).sort();
  if (!boot && !bootError && bootLoading) return <LoadingState />;
  if (bootError || !reviewRecordId(workspaceId) || !reviewRecordId(principalId) || !reviewRecordId(projectId) ||
    !current || current.project.workspaceId!==workspaceId || !["viewer","editor","admin"].includes(boot?.role??"") ||
    !reviewRecordId(deploymentId) || !environmentIds.length || new Set(environmentIds).size!==environmentIds.length ||
    envs.length>1 || views.length>1 || sections.length>1 || (explicitEnv!==null&&!environmentIds.includes(explicitEnv)))
    return <MissingState error={{status:404}} requested={requested} onRetry={()=>{}}/>;
  const readOnly=requested || views[0]==="details";
  const scope:DeploymentRunScope={workspaceId,principalId,projectId,environmentIds,explicitEnv,readOnly};
  // Remount before any new identity/environment can see the previous run, event buffer or recovery choice.
  const scopeKey=JSON.stringify([principalId,workspaceId,boot?.role,projectId,environmentIds,deploymentId,explicitEnv,readOnly]);
  return <ScopedDeploymentPage key={scopeKey} deploymentId={deploymentId} scope={scope}/>;
}

function ScopedDeploymentPage({deploymentId,scope}:{deploymentId:string;scope:DeploymentRunScope}) {
  const params = useSearchParams();
  const run = useDeploymentRun(deploymentId,scope);
  const held = run.deployment?.guidedReviewHeld === true;
  const explicit=run.deployment?.executionProtocol==="explicit-v1";
  const facts = useReleaseFacts(held||explicit ? null : run.deployment);
  const requested=!!params.get("section");

  if (!run.deployment || run.error) {
    if (run.loading) return <LoadingState />;
    return <MissingState error={run.error} onRetry={run.refresh} requested={requested} />;
  }
  const deployment = run.deployment;
  const intent=inspectionIntent(params,deployment.environmentId);
  if (deployment.id!==deploymentId || deployment.projectId!==scope.projectId || !scope.environmentIds.includes(deployment.environmentId) || intent==="invalid") return <MissingState error={{status:404}} onRetry={run.refresh} requested={requested}/>;
  if (held) return <HeldReleaseView key={JSON.stringify([deployment.id,deployment.revisionId,deployment.status])} deployment={deployment} scope={scope} intent={intent} refresh={run.refresh}/>;
  if (explicit) return <ExplicitReleaseView deployment={deployment}/>;
  if (!facts || deployment.projectId!==facts.projectId || facts.environment?.id!==deployment.environmentId || facts.environment?.projectId!==facts.projectId) return <MissingState error={{status:404}} onRetry={run.refresh} requested={requested}/>;
  if(intent==="recovery"&&!canInspectRecovery(deployment,facts.environment))
    return <UnavailableRecovery href={releaseLinks(facts.slug,deployment.environmentId,deployment.id).returnToSummary}/>;
  // An explicit journal/summary is a read-only inspection even while the same run is active.
  const kind = intent ? "details" : chooseDeploymentView(deployment as typeof deployment & { rollbackOf?: string }, { view: params.get("view") });

  switch (kind) {
    case "approval":
      return <ApprovalView deployment={deployment} facts={facts} onChanged={run.refresh} />;
    case "compact":
      return <CompactRunView deployment={deployment} logs={run.logs} streamOpen={run.streamOpen} facts={facts} onChanged={run.refresh} />;
    case "run":
      return <RunView deployment={deployment} logs={run.logs} streamOpen={run.streamOpen} facts={facts} onChanged={run.refresh} />;
    case "result":
      return <ResultView deployment={deployment} facts={facts} />;
    case "rolled-back":
      return <StoppedView deployment={deployment} facts={facts} variant="rolled-back" />;
    case "build-failed":
    case "details":
      return <InspectionView key={JSON.stringify([deployment.id,deployment.projectId,deployment.environmentId,intent,deployment.revisionId,deployment.previousRevisionId,facts.environment?.deployedRevisionId,canInspectRecovery(deployment,facts.environment)])} mode={kind} deployment={deployment} facts={facts}
        logs={run.logs} openLogs={intent==="log"} openRecovery={intent==="recovery"} focusSummary={intent==="summary"} />;
    case "stopped":
      return <StoppedView deployment={deployment} facts={facts} />;
  }
}
