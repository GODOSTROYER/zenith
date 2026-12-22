"use client";
/**
 * 04c Deploy first service / 04d First deployment outcome / 04e First deployment
 * stopped — one screen, chosen by `Deployment.status` as it streams in. Plus
 * the honest states the design does not draw: waiting for approval, rolling
 * back, not found, a load error, and the loading skeleton.
 *
 * Data: `useDeploymentStream` (GET /api/deployments/:id + SSE events), the
 * revision's manifest (GET /api/revisions/:id) for the card, and the project
 * payload (environments, revision numbers, changeset pricing) for the rest.
 * Every word on screen comes from `setupDeployView()`.
 */
import {useEffect,useRef,type ReactNode} from "react";
import {journalId} from "@/lib/view/deployment-log-journal";
import Link from "next/link";
import { useRouter,useSearchParams } from "next/navigation";
import { reviewRecordId } from "@/lib/view/overview-record-scope";
import type { DeploymentRunScope } from "@/components/deploy/run/use-deployment-run";
import { holdRecordState,holdTitle } from "@/lib/view/held-release-state";
import { useJson } from "@/lib/client/api";
import { useDeploymentStream } from "@/lib/client/setup-deploy";
import type { Revision } from "@/lib/domain/types";
import { setupDeployView, type SetupDeployView } from "@/lib/view/setup-deploy";
import { FocusedFlow, FlowActions } from "@/components/flow/focused-flow";
import { StatusCard } from "@/components/flow/status-card";
import { ServiceMark } from "@/components/marks";
import { useSelectedEnv } from "@/components/screens/project-data";
import { useProjectHref } from "@/components/shell/use-project-href";
import { useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { PRIMARY_LINK, QUIET_LINK, TEXT_LINK } from "./link-styles";
import { useRetryDeployment } from "./retry-deployment";

const BACK = { href: "/overview", label: "Projects" } as const;

export function SetupDeployScreen({ deploymentId }: { deploymentId: string }) {
  const {boot,loading,error}=useShell(),{data,projectId}=useSelectedEnv(),params=useSearchParams();
  const principalId=boot?.user?.id??(boot?.auth?.configured===false&&boot.auth.localDemo?"local":undefined);
  const workspaceId=boot?.workspace?.id,envs=params.getAll('env'),explicitEnv=envs[0]??null;
  const ids=data.environments.filter(e=>e.projectId===projectId&&reviewRecordId(e.id)).map(e=>e.id).sort();
  if(!boot&&loading&&!error)return <LoadingState/>;
  if(error||!reviewRecordId(principalId)||!reviewRecordId(workspaceId)||!reviewRecordId(projectId)||data.project?.workspaceId!==workspaceId||
     !reviewRecordId(deploymentId)||envs.length>1||(explicitEnv!==null&&!ids.includes(explicitEnv)))
    return <FocusedFlow back={BACK} placement="center" title="Deployment not found" subtitle="This record is unavailable in the selected project and environment." />;
  const scope:DeploymentRunScope={workspaceId,principalId,projectId,environmentIds:ids,explicitEnv,readOnly:false};
  return <VerifiedSetupDeployment key={JSON.stringify([workspaceId,principalId,boot?.role,projectId,ids,explicitEnv,deploymentId])} deploymentId={deploymentId} scope={scope}/>;
}

function VerifiedSetupDeployment({deploymentId,scope}:{deploymentId:string;scope:DeploymentRunScope}) {
  const router = useRouter();
  const href = useProjectHref();
  const { boot } = useShell();
  const { data, projectId } = useSelectedEnv();
  const stream = useDeploymentStream(deploymentId,scope);
  const dep = stream.deployment;
  const ours = dep && dep.id===deploymentId && dep.projectId===projectId && scope.environmentIds.filter(id=>id===dep.environmentId).length===1 && (!scope.explicitEnv||dep.environmentId===scope.explicitEnv) ? dep : undefined;
  const held=ours?.guidedReviewHeld===true, explicit=ours?.executionProtocol==="explicit-v1";
  const legacy=ours&&!held&&!explicit?ours:undefined;

  const revision = useJson<{ revision: Revision }>(legacy ? `/api/revisions/${encodeURIComponent(legacy.revisionId)}` : null);
  const environment = ours ? data.environments.find((e) => e.id === ours.environmentId) : undefined;
  const snapshot = ours && revision.data?.revision.id === ours.revisionId && revision.data.revision.projectId === projectId
    ? revision.data.revision : undefined;
  const numberOf = (id: string | undefined) =>
    id ? (data.revisions.find((r) => r.id === id)?.number ?? (snapshot?.id === id ? snapshot.number : undefined)) : undefined;
  const provider = environment ? boot?.connections.find((c) => c.id === environment.connectionId)?.provider : undefined;

  const view = setupDeployView({
    deployment: legacy??null,
    projectId,
    environment,
    revisionNumber: numberOf(ours?.revisionId),
    previousRevisionNumber: numberOf(ours?.previousRevisionId),
    manifest: snapshot?.manifest,
    changeset: environment ? data.changesets[environment.id] : undefined,
    provider,
  });

  const retry = useRetryDeployment({
    projectId,
    deploymentId: legacy && view.state === "stopped" ? legacy.id : undefined,
    environment,
    onStarted: (id) => router.push(href(`setup/deploy/${id}`, { env: environment?.id })),
  });

  if(held&&ours){
    const state=holdRecordState(ours),target=href(`deploys/${encodeURIComponent(ours.id)}`,{env:ours.environmentId,view:"details"});
    return <FocusedFlow back={BACK} placement="center" ground="dots" title={holdTitle[state]}
      subtitle={state==="uncertain"?"The stored hold is inconsistent. Check its exact release record.":"This is a local release record, not a running AWS deployment."}
      footer={<Link href={target} className={PRIMARY_LINK}>View local hold</Link>} />;
  }
  if(explicit&&ours){
    if(stream.error||data.project.id!==projectId||boot?.auth.configured!==true||boot.user?.id!==scope.principalId||
       !["viewer","editor","admin"].includes(boot.role??"")||ours.executor!=="workflow"||
       ![ours.id,ours.revisionId,ours.operationId].every(journalId))
      return <FocusedFlow back={BACK} placement="center" title="Deployment record unavailable" subtitle="This release record could not be verified here." />;
    return <ExplicitSetupHandoff href={href(`deploys/${encodeURIComponent(ours.id)}`,{env:ours.environmentId,view:"details"})} />;
  }
  if (!dep && stream.loading) return <LoadingState />;

  if (!dep && stream.error && stream.error.status !== 404) {
    return (
      <FocusedFlow
        back={BACK}
        placement="center"
        ground="dots"
        title="This deployment could not be loaded"
        subtitle={`${stream.error.message}${stream.error.fix ? ` ${stream.error.fix}` : ""}`}
        footer={
          <FlowActions
            secondary={
              <Link href="/overview" className={QUIET_LINK}>
                Back to projects
              </Link>
            }
            primary={
              <Button variant="primary" block onClick={stream.refresh}>
                Try again
              </Button>
            }
          />
        }
      />
    );
  }

  if (view.state === "not_found") {
    return (
      <FocusedFlow
        back={BACK}
        placement="center"
        ground="dots"
        title={view.title}
        subtitle={view.subtitle}
        footer={
          <FlowActions
            secondary={
              <Link href={href("deploys")} className={QUIET_LINK}>
                Open deploys
              </Link>
            }
            primary={
              <Link href="/overview" className={PRIMARY_LINK}>
                Back to projects
              </Link>
            }
          />
        }
      />
    );
  }

  const detailsHref = href(`deploys/${encodeURIComponent(deploymentId)}`, { env: environment?.id, view: view.state === "completed" || view.state === "stopped" ? "details" : undefined });
  const detailsLink = (
    <Link href={detailsHref} className={TEXT_LINK}>
      View deployment details
    </Link>
  );

  let footer: ReactNode = null;
  if (view.state === "completed") {
    footer = (
      <div className="flex flex-col items-center gap-3">
        <Link href="/overview" className={`${PRIMARY_LINK} min-w-[192px]`}>
          Back to projects
        </Link>
        <div className="flex flex-wrap items-center justify-center gap-x-5">
          <Link href={href("", { env: environment?.id })} className={TEXT_LINK}>
            Open canvas
          </Link>
          {detailsLink}
        </div>
      </div>
    );
  } else if (view.state === "stopped") {
    footer = (
      <div className="flex flex-col items-center gap-3">
        <FlowActions
          secondary={
            <Link href={href("setup/review", { env: environment?.id })} className={QUIET_LINK}>
              Review draft
            </Link>
          }
          primary={retry.button}
        />
        {retry.reason && (
          <p role="note" className="max-w-[520px] text-center text-[13px] text-ink-mute">
            {retry.reason}
          </p>
        )}
        {detailsLink}
        {retry.dialog}
      </div>
    );
  } else if (view.state === "awaiting_approval") {
    footer = (
      <div className="flex flex-col items-center gap-3">
        <p className="max-w-[420px] text-center text-[13px] text-ink-mute">
          {boot?.role === "admin"
            ? "You can approve it from the deployment details. On production, the approval has to come from someone other than the person who started it."
            : "A workspace admin approves it from the deployment details. On production, that has to be someone other than the person who started it."}
        </p>
        <Link href={detailsHref} className={`${PRIMARY_LINK} min-w-[192px]`}>
          Open deployment details
        </Link>
      </div>
    );
  } else {
    // deploying / rolling back: nothing to press but the way to the full log.
    footer = <div className="flex justify-center">{detailsLink}</div>;
  }

  return (
    <FocusedFlow back={BACK} placement="center" ground="dots" title={view.title} subtitle={view.subtitle} footer={footer}>
      <DeployCard view={view} />
    </FocusedFlow>
  );
}

function DeployCard({ view }: { view: SetupDeployView }) {
  const { card, status, simulated } = view;
  const badge = (
    <StatusBadge
      tone={status.tone}
      secondary={simulated && view.state !== "completed" ? "Local" : undefined}
      secondaryTone="idle"
    >
      {status.word}
    </StatusBadge>
  );
  return (
    <div className="flex flex-col items-center text-center">
      {card ? (
        <StatusCard
          mark={<ServiceMark kind={card.mark} size={26} />}
          title={card.title}
          source={
            <>
              {card.source}
              {card.moreCount > 0 && (
                <span className="text-ink-faint">
                  {" "}
                  · +{card.moreCount} more
                </span>
              )}
            </>
          }
          status={badge}
          price={
            card.priceText && (
              <span title="Estimated monthly cost of this revision at list prices — not a bill.">
                <span className="font-normal text-ink-faint">est. </span>
                {card.priceText}
              </span>
            )
          }
        />
      ) : (
        <StatusCard
          mark={<Skeleton width={26} height={26} round />}
          title={<Skeleton width={120} height={18} />}
          source={<Skeleton width={140} height={14} />}
          status={badge}
        />
      )}
      {/* 04c draws the caption; 04d / 04e do not (their title already names the revision). */}
      {view.caption && view.state !== "completed" && view.state !== "stopped" && (
        <p className="mt-6 text-[14px] text-ink-mute">{view.caption}</p>
      )}
      {view.website ? (
        <p role="note" className="mt-4 max-w-[460px] text-[14px] leading-6 text-ink-mute">
          {view.website.note}
        </p>
      ) : simulated && view.state !== "deploying" ? (
        <p className="mt-3 text-[13px] text-ink-mute">Local rehearsal · no public website is published.</p>
      ) : null}
    </div>
  );
}

function LoadingState() {
  return (
    <FocusedFlow
      back={BACK}
      placement="center"
      ground="dots"
      title={<Skeleton width={260} height={30} className="mx-auto" />}
      subtitle={<Skeleton width={300} height={16} className="mx-auto" />}
    >
      <div aria-busy="true" aria-label="Loading the deployment" className="flex flex-col items-center">
        <div className="w-full max-w-[316px] rounded-card border border-line bg-bg2 p-5">
          <Skeleton width={160} height={22} />
          <Skeleton width={130} height={14} className="mt-4" />
          <div className="mt-4 flex justify-between border-t border-line pt-4">
            <Skeleton width={80} height={14} />
            <Skeleton width={70} height={14} />
          </div>
        </div>
        <Skeleton width={150} height={14} className="mt-6" />
      </div>
    </FocusedFlow>
  );
}

/** Pasted first-service links must not display a native queued/held record as a
 * running legacy workflow. Only navigate to the scoped, read-only details. */
function ExplicitSetupHandoff({href}:{href:string}){
  const router=useRouter(),sent=useRef<string|null>(null);
  useEffect(()=>{if(sent.current!==href){sent.current=href;router.replace(href);}},[href,router]);
  return <FocusedFlow back={BACK} placement="center" title="Opening deployment record"
    subtitle="Approval, progress and serving evidence are recorded there."
    footer={<Link href={href} prefetch={false} className={PRIMARY_LINK}>View deployment record</Link>} />;
}
