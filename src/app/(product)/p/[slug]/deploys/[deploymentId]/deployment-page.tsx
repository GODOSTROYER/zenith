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
import { ArrowLeft } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { PageLayout } from "@/components/flow/page-layout";
import { ErrorNote } from "@/components/screens/action-confirm";
import { useProjectHref } from "@/components/shell/use-project-href";
import { LinkButton } from "@/components/deploy/run/outcome";
import { useDeploymentRun } from "@/components/deploy/run/use-deployment-run";
import { useReleaseFacts } from "@/components/deploy/run/use-release-facts";
import { chooseDeploymentView } from "@/lib/view/deploys-run";
import { ApprovalView } from "./approval-view";
import { ResultView } from "./result-view";
import { CompactRunView, RunView } from "./run-view";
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

function MissingState({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const href = useProjectHref();
  const status = (error as { status?: number } | undefined)?.status;
  const notFound = status === 404;
  return (
    <PageLayout width="narrow">
      <h1 className="text-[24px] font-semibold leading-tight text-ink sm:text-[32px]">
        {notFound ? "Deployment not found" : "This deployment didn't load"}
      </h1>
      <p className="mt-3 text-[15px] leading-6 text-ink-mute">
        {notFound
          ? "There is no deployment with this id in this workspace. It may belong to another workspace, or the link is incomplete."
          : "Zenith couldn't read this deployment just now. Nothing about it has changed."}
      </p>
      {!notFound && error !== undefined && <ErrorNote error={error} className="mt-6" />}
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

export function DeploymentPage({ deploymentId }: { deploymentId: string }) {
  const params = useSearchParams();
  const run = useDeploymentRun(deploymentId);
  const facts = useReleaseFacts(run.deployment);

  if (!run.deployment || !facts) {
    if (run.loading) return <LoadingState />;
    return <MissingState error={run.error} onRetry={run.refresh} />;
  }
  const deployment = run.deployment;
  const kind = chooseDeploymentView(deployment as typeof deployment & { rollbackOf?: string }, { view: params.get("view") });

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
      // TODO(S8-B): render `<BuildFailedView deployment={deployment} facts={facts} logs={run.logs} />`
      // from "./build-failed-view" (36). Until it lands, a build failure uses the stopped layout.
      return <StoppedView deployment={deployment} facts={facts} />;
    case "details":
      // TODO(S8-B): render `<DetailsView … />` from "./details-view" (50, `?view=details`).
      // Until it lands, `?view=details` shows the outcome layout for the same deployment.
      return renderOutcome(chooseDeploymentView(deployment), deployment, facts);
    case "stopped":
      return <StoppedView deployment={deployment} facts={facts} />;
  }
}

/** The outcome layout of a finished deployment (the details fallback). */
function renderOutcome(
  kind: ReturnType<typeof chooseDeploymentView>,
  deployment: NonNullable<ReturnType<typeof useDeploymentRun>["deployment"]>,
  facts: NonNullable<ReturnType<typeof useReleaseFacts>>
) {
  if (kind === "result") return <ResultView deployment={deployment} facts={facts} />;
  if (kind === "rolled-back") return <StoppedView deployment={deployment} facts={facts} variant="rolled-back" />;
  return <StoppedView deployment={deployment} facts={facts} />;
}
