"use client";
/**
 * 16 Deployment result — a deployment that succeeded.
 *
 * Execution success is separate from website publication. A historical run
 * cannot claim it is current, and only a scoped local preview is linkable. Left: the release card; right: the finished steps with the total.
 * Footer: Roll back (real `deploy.rollback` to the revision this replaced), What
 * changed? (Gimbal), View logs, Back to Canvas.
 */
import type { ReactNode } from "react";
import { ArrowLeft, List } from "lucide-react";
import type { Deployment } from "@/lib/domain/types";
import { completedDeploymentResult } from "@/lib/view/deployment-result";
import { PageLayout } from "@/components/flow/page-layout";
import { SimulatedChip } from "@/components/screens/badges";
import { useProjectHref } from "@/components/shell/use-project-href";
import { releaseLinks } from "@/components/deploy/run/release-links";
import { DeploySteps } from "@/components/deploy/run/deploy-steps";
import { GimbalLink, LinkButton, OutcomeFooter, OutcomeHeader, ReleaseCard } from "@/components/deploy/run/outcome";
import type { ReleaseFacts } from "@/components/deploy/run/use-release-facts";
import { RollbackControl, useGate } from "./controls";
import { SANDBOX_RUN } from "./run-view";

export interface ResultViewProps {
  deployment: Deployment;
  facts: ReleaseFacts;
}

/** The outcome grid: card left, steps right; stacked on phones. */
export function OutcomeGrid({ card, steps }: { card: ReactNode; steps: ReactNode }) {
  return (
    <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,1fr)_460px] lg:gap-[78px]">
      <div className="min-w-0">{card}</div>
      <div className="min-w-0 lg:pt-2">{steps}</div>
    </div>
  );
}

export function ResultView({ deployment, facts }: ResultViewProps) {
  const href = useProjectHref();
  const links = releaseLinks(facts.slug, deployment.environmentId, deployment.id, facts.revisionNumber);
  const rollbackGate = useGate("deploy.rollback", "editor", "Rolling back");
  const n = facts.revisionNumber;
  const named = n !== undefined ? `Revision ${n}` : "This revision";
  const result = completedDeploymentResult(deployment, {
    rehearsal: facts.envSimulated === true, revisionNumber: n, environment: facts.environment,
  });
  const question = n !== undefined ? `What changed in revision ${n}?` : "What changed in this deployment?";
  return (
    <PageLayout width="view">
      <OutcomeHeader
        tone="ok"
        title={result.title}
        sentence={result.website.note}
        badges={facts.envSimulated ? <SimulatedChip title={SANDBOX_RUN} /> : undefined}
      />
      <OutcomeGrid
        card={
          <ReleaseCard
            title={facts.title}
            subtitle={facts.subtitle}
            address={facts.address}
            showPreview={facts.isLiveNow && facts.envSimulated === true}
            provider={facts.providerName}
            region={facts.region}
            monthlyUsd={facts.isLiveNow ? facts.monthlyUsd : undefined}
            costSimulated={facts.costSimulated}
            previous={deployment.previousRevisionId ? { number: facts.previousNumber, live: false } : null}
          />
        }
        steps={<DeploySteps deployment={deployment} variant="summary" rollback={facts.rollback} subtitles={{ verify: result.summary }} />}
      />
      <OutcomeFooter
        left={
          <>
            <RollbackControl
              environmentId={deployment.environmentId}
              projectId={facts.projectId}
              envName={facts.envName}
              isProd={facts.isProd}
              toRevisionId={deployment.previousRevisionId}
              toNumber={facts.previousNumber}
              gate={rollbackGate}
              unavailable={
                facts.isLiveNow ? undefined : `${named} is not the current revision in ${facts.envName}, so there is nothing to roll back from here.`
              }
              className="sm:px-7"
            />
            <GimbalLink href={href("", { env: deployment.environmentId, panel: "gimbal", ask: question, context: `deployment:${deployment.id}` })}>What changed?</GimbalLink>
          </>
        }
        right={
          <>
            <LinkButton href={links.journal} icon={<List />}>
              View deployment log
            </LinkButton>
            <LinkButton href={href("", { env: deployment.environmentId })} variant="primary" icon={<ArrowLeft />}>
              Back to Canvas
            </LinkButton>
          </>
        }
      />
    </PageLayout>
  );
}
