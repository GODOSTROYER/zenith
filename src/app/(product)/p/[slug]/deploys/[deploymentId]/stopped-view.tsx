"use client";
/**
 * 16b Deployment stopped — failed outside Build, or cancelled — and the
 * rolled-back page, which shares the layout but keeps its own name.
 *
 * "Revision M is still live" is said only when it is (`deploymentOutcome()
 * .previousStillLive`). The failed group is red with a short reason, a fix link
 * when the failed step targets a service, and the raw error under "Details".
 * Footer: Review draft, Why did it stop? (Gimbal), View logs, Retry deployment
 * (an immutable rerun after a new review on supported local Sandbox).
 */
import { ArrowLeft, FileText } from "lucide-react";
import Link from "next/link";
import type { Deployment } from "@/lib/domain/types";
import { PageLayout } from "@/components/flow/page-layout";
import { SimulatedChip } from "@/components/screens/badges";
import { useProjectHref } from "@/components/shell/use-project-href";
import { releaseLinks } from "@/components/deploy/run/release-links";
import { RecoverySignal, RecoveryDisclosure } from "@/components/deploy/run/recovery-signal";
import { GimbalLink, LinkButton, ReleaseCard } from "@/components/deploy/run/outcome";
import type { ReleaseFacts } from "@/components/deploy/run/use-release-facts";
import { deployPhases } from "@/lib/view/deploy-phases";
import { failedServiceId, stopReason } from "@/lib/view/deploys-run";
import { RetryControl, useGate } from "./controls";

import { SANDBOX_RUN } from "./run-view";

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

export function StoppedView({ deployment, facts, variant = "stopped" }: StoppedViewProps) {
  const href = useProjectHref();
  const links = releaseLinks(facts.slug, deployment.environmentId, deployment.id, facts.revisionNumber);
  const retryGate = useGate("deploy.retry", "editor", "Retrying a deployment");
  const reason = stopReason(deployment);
  const copy = stoppedCopy(deployment, facts, variant);
  const serviceId = failedServiceId(reason.step, facts.manifest);

  const recorded = facts.liveNumber ?? (facts.environment?.deployedRevisionId === null ? null : undefined);
  return (
    <PageLayout width="view">
      <LinkButton href={href("deploys", {env:deployment.environmentId})} icon={<ArrowLeft />}>Deployments</LinkButton>
      <header className="mb-6 mt-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="app-page-title">Release overview</h1>
        {facts.envSimulated && <SimulatedChip title={SANDBOX_RUN} />}
      </header>
      <RecoverySignal status={variant === "rolled-back" ? "rolled_back" : deployment.status === "cancelled" ? "cancelled" : "failed"}
        revision={facts.revisionNumber} phases={deployPhases(deployment,{rollback:facts.rollback})} environment={facts.envName}
        recorded={recorded} production={facts.isProd} rehearsal={facts.envSimulated} message={facts.title}
        error={reason.raw} journal={links.journal}
        secondary={<Link href={links.details} className="rounded-ctl text-[13px] font-medium text-ink-mute hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-focus">Inspect release</Link>} />
      <div className="mt-6 max-w-3xl space-y-4">
        <RecoveryDisclosure label="Release details">
          <p className="mb-3">{copy.sentence} A revision record does not verify public traffic or cleanup.</p>
          <ReleaseCard title={facts.title} subtitle={facts.subtitle} address={facts.address} provider={facts.providerName} region={facts.region}
            monthlyUsd={facts.monthlyUsd} costSimulated={facts.costSimulated}
            previous={deployment.previousRevisionId ? {number:facts.previousNumber,live:facts.outcome.previousStillLive}:null} />
        </RecoveryDisclosure>
        <RecoveryDisclosure label="Recovery options">
          <div className="flex flex-wrap items-center gap-3">
            <LinkButton href={href("", {env:deployment.environmentId,panel:"review"})} icon={<FileText/>}>Review draft</LinkButton>
            {serviceId && <LinkButton href={href("", {env:deployment.environmentId,panel:"service",service:serviceId,tab:"configuration"})}>Service settings</LinkButton>}
            <GimbalLink href={href("",{env:deployment.environmentId,panel:"gimbal",ask:"Explain this deployment outcome",context:`deployment:${deployment.id}`})}>Explain outcome</GimbalLink>
            {variant === "stopped" && <RetryControl deploymentId={deployment.id} projectId={facts.projectId} environmentId={deployment.environmentId} envName={facts.envName} isProd={facts.isProd} gate={retryGate} />}
          </div>
        </RecoveryDisclosure>
      </div>
    </PageLayout>
  );
}
