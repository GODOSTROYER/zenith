"use client";
/**
 * 16 Deployment result — a deployment that succeeded.
 *
 * "Revision N is live" only while it still is (`Environment.deployedRevisionId`);
 * an older success that a later deployment replaced says "Revision N
 * deployed" and names what is live now, and Roll back explains why it does not
 * apply. Left: the release card; right: the finished steps with the total.
 * Footer: Roll back (real `deploy.rollback` to the revision this replaced), What
 * changed? (Gimbal), View logs, Back to Canvas.
 */
import type { ReactNode } from "react";
import { ArrowLeft, List } from "lucide-react";
import type { Deployment } from "@/lib/domain/types";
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
  const title = facts.isLiveNow ? `${named} is live` : `${named} deployed`;
  const sentence = facts.isLiveNow
    ? `Health checks passed. Your app is now serving traffic on ${n !== undefined ? `revision ${n}` : "this revision"}.`
    : `Health checks passed when it ran. ${facts.liveNumber !== null ? `Revision ${facts.liveNumber} has replaced it in ${facts.envName}.` : `Nothing is live in ${facts.envName} now.`}`;
  const question = n !== undefined ? `What changed in revision ${n}?` : "What changed in this deployment?";
  return (
    <PageLayout width="view">
      <OutcomeHeader
        tone="ok"
        title={title}
        sentence={sentence}
        badges={facts.envSimulated ? <SimulatedChip title={SANDBOX_RUN} /> : undefined}
      />
      <OutcomeGrid
        card={
          <ReleaseCard
            title={facts.title}
            subtitle={facts.subtitle}
            address={facts.address}
            addressLink={facts.isLiveNow}
            provider={facts.providerName}
            region={facts.region}
            monthlyUsd={facts.isLiveNow ? facts.monthlyUsd : undefined}
            costSimulated={facts.costSimulated}
            previous={deployment.previousRevisionId ? { number: facts.previousNumber, live: false } : null}
          />
        }
        steps={<DeploySteps deployment={deployment} variant="summary" rollback={facts.rollback} />}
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
                facts.isLiveNow ? undefined : `${named} is no longer live in ${facts.envName}, so there is nothing to roll back from here.`
              }
              className="sm:px-7"
            />
            <GimbalLink href={href("", { env: deployment.environmentId, panel: "gimbal", ask: question, context: `deployment:${deployment.id}` })}>What changed?</GimbalLink>
          </>
        }
        right={
          <>
            <LinkButton href={links.logs} icon={<List />}>
              {links.logsLabel}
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
