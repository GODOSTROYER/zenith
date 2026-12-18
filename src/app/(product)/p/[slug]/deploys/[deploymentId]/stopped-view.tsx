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
import { FileText, List } from "lucide-react";
import Link from "next/link";
import type { Deployment } from "@/lib/domain/types";
import { PageLayout } from "@/components/flow/page-layout";
import { SimulatedChip } from "@/components/screens/badges";
import { useProjectHref } from "@/components/shell/use-project-href";
import { releaseLinks } from "@/components/deploy/run/release-links";
import { DeploySteps } from "@/components/deploy/run/deploy-steps";
import { GimbalLink, LinkButton, OutcomeFooter, OutcomeHeader, ReleaseCard } from "@/components/deploy/run/outcome";
import type { ReleaseFacts } from "@/components/deploy/run/use-release-facts";
import type { DeployPhase } from "@/lib/view/deploy-phases";
import { failedServiceId, stopReason } from "@/lib/view/deploys-run";
import { RetryControl, useGate } from "./controls";
import { OutcomeGrid } from "./result-view";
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
  const still =
    facts.outcome.previousStillLive && facts.previousNumber !== undefined ? ` Revision ${facts.previousNumber} is still live.` : "";
  if (variant === "rolled-back") {
    const now = facts.liveNumber !== null ? ` Revision ${facts.liveNumber} is live in ${facts.envName}.` : "";
    return { title: "Rolled back", tone: "idle", sentence: `${named} was rolled back.${now}` };
  }
  if (deployment.status === "cancelled") {
    return { title: "Deployment stopped", tone: "err", sentence: `Deployment cancelled. Steps that finished stay applied.${still}` };
  }
  return { title: "Deployment stopped", tone: "err", sentence: `${named} ${stopReason(deployment).clause}.${still}` };
}

export function StoppedView({ deployment, facts, variant = "stopped" }: StoppedViewProps) {
  const href = useProjectHref();
  const links = releaseLinks(facts.slug, deployment.environmentId, deployment.id, facts.revisionNumber);
  const retryGate = useGate("deploy.retry", "editor", "Retrying a deployment");
  const reason = stopReason(deployment);
  const copy = stoppedCopy(deployment, facts, variant);
  const serviceId = failedServiceId(reason.step, facts.manifest);

  const renderFailure = (phase: DeployPhase) => (
    <div className="space-y-1.5">
      {serviceId && (
        <Link
          href={href("", { env: deployment.environmentId, panel: "service", service: serviceId, tab: "configuration" })}
          className="inline-flex items-center gap-1.5 text-[13.5px] font-semibold text-signal-text hover:underline underline-offset-4"
        >
          {phase.key === "verify" ? "Fix health check" : "Check the service configuration"}
          <span aria-hidden="true">→</span>
        </Link>
      )}
      <p className="text-[13.5px] leading-5 text-ink-mute">{reason.detail}</p>
    </div>
  );

  const previousLive = facts.outcome.previousStillLive;
  return (
    <PageLayout width="view">
      <OutcomeHeader
        tone={copy.tone}
        title={copy.title}
        sentence={copy.sentence}
        badges={facts.envSimulated ? <SimulatedChip title={SANDBOX_RUN} /> : undefined}
      />
      <OutcomeGrid
        card={
          <ReleaseCard
            title={facts.title}
            subtitle={facts.subtitle}
            address={facts.address}
            provider={facts.providerName}
            region={facts.region}
            monthlyUsd={facts.monthlyUsd}
            costSimulated={facts.costSimulated}
            previous={deployment.previousRevisionId ? { number: facts.previousNumber, live: previousLive } : null}
          />
        }
        steps={
          <>
            <DeploySteps deployment={deployment} variant="summary" rollback={facts.rollback} renderFailure={renderFailure} />
            {reason.raw && (
              <details className="mt-8 rounded-card border border-line bg-bg2 px-4 py-3 text-[13px]">
                <summary className="cursor-pointer font-medium text-ink">Details</summary>
                <p className="mt-2 whitespace-pre-wrap break-words font-mono text-[12.5px] leading-5 text-ink-mute">{reason.raw}</p>
                {reason.step && <p className="mt-2 text-[12.5px] text-ink-faint">Step: {reason.step.title}</p>}
              </details>
            )}
          </>
        }
      />
      <OutcomeFooter
        left={
          <>
            <LinkButton href={href("", { env: deployment.environmentId, panel: "review" })} icon={<FileText />} className="sm:px-7">
              Review draft
            </LinkButton>
            <GimbalLink
              href={href("", {
                env: deployment.environmentId,
                panel: "gimbal",
                ask: variant === "rolled-back" ? "Why was this deployment rolled back?" : "Why did this deployment stop?",
                context: `deployment:${deployment.id}`,
              })}
            >
              {variant === "rolled-back" ? "Why was it rolled back?" : "Why did it stop?"}
            </GimbalLink>
          </>
        }
        right={
          <>
            <LinkButton href={links.journal} icon={<List />}>
              View deployment log
            </LinkButton>
            {variant === "stopped" && <RetryControl deploymentId={deployment.id} projectId={facts.projectId} environmentId={deployment.environmentId} envName={facts.envName} isProd={facts.isProd} gate={retryGate} />}
          </>
        }
      />
    </PageLayout>
  );
}
