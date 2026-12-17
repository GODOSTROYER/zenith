"use client";
/**
 * 43 Production approvals, state 2 — "Request approval", the requester's view.
 *
 * Real: the project, the environment and its policy, the working changeset
 * against that environment (title from the first change group), the current
 * release, hosting, region and the monthly estimate — all from
 * `GET /api/projects/:slug?env=` plus the workspace bootstrap.
 * The approval-only action parks a local Sandbox revision. It never
 * invokes a deployment, including when the environment policy changed.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, GitBranch } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { Skeleton } from "@/components/ui/skeleton";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { ErrorNote } from "@/components/screens/action-confirm";
import { useShell } from "@/components/shell/shell-context";
import { requestDeploymentApproval, useRequestProject, type ApprovalDraftReview } from "@/lib/client/team-access-approvals";
import { useRefreshAfterAction } from "@/components/screens/use-run-action";
import { money } from "@/lib/view/cost";
import { v1View } from "@/lib/resources/upgrade";
import { previewEnvironment, requestApprovalSummary, type RequestApprovalSummary } from "@/lib/view/team-access-approvals";
import { AuditLogLink, LinkButton } from "../parts";

export const REVIEW_NOTE = "Changing the draft or the requester’s access requires a new review.";

export function RequestApprovalScreen() {
  const params = useSearchParams();
  const { boot, error: bootError, refresh: refreshBoot } = useShell();
  const projectParam = params.get("project");
  const project = boot
    ? projectParam
      ? boot.projects.find((p) => p.slug === projectParam || p.id === projectParam)
      : boot.projects[0]
    : undefined;
  const envParam = params.get("env");
  const projectEnvs = useMemo(
    () => (boot && project ? boot.environments.filter((e) => e.projectId === project.id) : []),
    [boot, project]
  );
  const env = envParam ? projectEnvs.find((e) => e.id === envParam) : previewEnvironment(projectEnvs);
  const payload = useRequestProject(project?.slug, env?.id);
  const back = project ? `/p/${encodeURIComponent(project.slug)}` : "/overview";
  const payloadMatches = payload.data?.project.id === project?.id;
  const currentEnv = payloadMatches ? payload.data?.environments.find(e => e.id === env?.id) : undefined;
  const review = payloadMatches && payload.data && currentEnv ? {
    reviewedManifestHash: payload.data.manifestHash,
    reviewedRevisionId: currentEnv.deployedRevisionId ?? null,
    reviewedConnectionId: currentEnv.connectionId,
  } : undefined;

  const summary: RequestApprovalSummary | undefined = useMemo(() => {
    if (!boot || !project) return undefined;
    if (!env) return { kind: "no_environment" };
    if (!payload.data || !currentEnv || payload.error) return undefined;
    return requestApprovalSummary({
      environment: currentEnv,
      changeset: payload.data.changesets[env.id],
      workingManifest: v1View(payload.data.project.workingManifest),
      revisions: payload.data.revisions,
      connections: boot.connections,
      providers: boot.providers,
    });
  }, [boot, project, env, currentEnv, payload.data, payload.error]);

  let body: ReactNode;
  if (!boot) {
    body = bootError ? <Failure error={bootError} retry={refreshBoot} /> : <CardSkeleton />;
  } else if (!project) {
    body = (
      <EmptyState
        title={projectParam ? "Project not found" : "No project yet"}
        body={projectParam ? "This project isn't in your workspace. Pick one from Projects." : "Create a project, make a change, then request approval to deploy it."}
        action={<LinkButton href="/overview">Go to projects</LinkButton>}
      />
    );
  } else if (summary) {
    body = <SummaryBody summary={summary} projectName={project.name} projectId={project.id} envId={env?.id ?? ""} back={back} review={review} />;
  } else if (payload.error) {
    body = <Failure error={payload.error} retry={payload.refresh} />;
  } else {
    body = <CardSkeleton />;
  }

  return (
    <PageLayout width="narrow">
      <div className="mx-auto w-full max-w-[560px]">
        <PageHeader
          back={{ href: back, label: "Back" }}
          secondaryActions={<AuditLogLink />}
          title="Request approval"
          meta="A workspace owner or admin can review this change."
        />
        {body}
      </div>
    </PageLayout>
  );
}

function Failure({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3">
      <ErrorNote error={error} />
      <Button onClick={retry}>Try again</Button>
    </div>
  );
}

function CardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the draft" className="flex flex-col gap-4 rounded-card border border-line bg-bg2 p-6">
      <Skeleton width="40%" height={20} />
      <Skeleton width="30%" />
      <Skeleton width="60%" height={18} />
      <Skeleton />
      <Skeleton />
    </div>
  );
}

function SummaryBody({
  summary,
  projectName,
  projectId,
  envId,
  back,
  review,
}: {
  summary: RequestApprovalSummary;
  projectName: string;
  projectId: string;
  envId: string;
  back: string;
  review?: ApprovalDraftReview;
}) {
  if (summary.kind === "no_environment")
    return (
      <EmptyState
        title="No environment to deploy to"
        body={`${projectName} has no environment yet. Create one before asking for approval.`}
        action={<LinkButton href={back}>Open {projectName}</LinkButton>}
      />
    );
  if (summary.kind === "no_approval")
    return (
      <EmptyState
        title={`${summary.environmentName} doesn’t need approval`}
        body={`Deploying to ${summary.environmentName} starts right away. Approval is set per environment.`}
        action={<LinkButton href={back}>Open {projectName}</LinkButton>}
      />
    );
  if (summary.kind === "no_changes")
    return (
      <EmptyState
        title="No draft to review"
        body={`The draft matches what ${summary.environmentName} runs. Make a change first, then request approval.`}
        action={<LinkButton href={back}>Open {projectName}</LinkButton>}
      />
    );
  return <RequestCard summary={summary} projectName={projectName} projectId={projectId} envId={envId} back={back} review={review} />;
}

function RequestCard({
  summary,
  projectName,
  projectId,
  envId,
  back,
  review,
}: {
  summary: Extract<RequestApprovalSummary, { kind: "ready" }>;
  projectName: string;
  projectId: string;
  envId: string;
  back: string;
  review?: ApprovalDraftReview;
}) {
  const { boot } = useShell();
  const router = useRouter();
  const refresh = useRefreshAfterAction();
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const you = boot?.user?.name || "You";
  const connection = boot?.connections.find(c => c.id === review?.reviewedConnectionId && c.workspaceId === boot?.workspace.id);
  const blocked = !review || !boot ? "The current draft must load first."
    : boot.role !== "editor" && boot.role !== "admin" && boot.auth.configured
      ? "Viewers can't request a deployment. Ask a developer or an admin."
      : connection?.provider !== "sandbox" || connection.status === "disconnected"
        ? "Standalone requests currently need a connected local Sandbox environment." : undefined;

  const submit = async () => {
    if (submitting.current || blocked || !review) return;
    submitting.current = true;
    setBusy(true);
    setFailure(undefined);
    const result = await requestDeploymentApproval(projectId, envId, review);
    if (!result.ok || result.data.status !== "awaiting_approval" || !result.data.deploymentId) {
      setFailure(result.ok ? "The approval was not confirmed. Inspect the approval list before retrying." : [result.message, result.fix].filter(Boolean).join(" "));
      submitting.current = false;
      setBusy(false);
      return;
    }
    refresh();
    router.push(`${back}/deploys/${encodeURIComponent(result.data.deploymentId)}?env=${encodeURIComponent(envId)}`);
  };
  const { currentUsd, afterUsd } = summary.estimate;

  return (
    <>
      <section aria-labelledby="request-project" className="rounded-card border border-line bg-bg2 px-5 py-5 sm:px-6">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="request-project" className="flex items-center gap-2 text-[18px] font-semibold leading-7 text-ink">
              <GitBranch aria-hidden="true" className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75} />
              <span className="truncate">{projectName}</span>
            </h2>
            <p className="mt-1 flex flex-wrap gap-x-2 text-[13.5px] text-ink-mute">
              <span>{summary.environmentName}</span>
              <span aria-hidden="true">/</span>
              <span>{you}</span>
            </p>
          </div>
          <Chip tone="signal" icon={<span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />}>
            Draft
          </Chip>
        </div>

        <div className="mt-4 border-t border-line pt-4">
          <p className="text-[16px] font-semibold leading-6 text-ink">{summary.title}</p>
          {summary.subtitle && <p className="text-[13.5px] leading-5 text-ink-mute">{summary.subtitle}</p>}
          {summary.more && <p className="mt-1 text-[13px] leading-5 text-ink-mute">{summary.more}</p>}
        </div>

        <KeyValueList className="mt-4 border-t border-line pt-2" aria-label="Release">
          <KeyValueRow label="Current release" value={summary.currentRelease} />
          <KeyValueRow
            label="Hosting"
            value={
              <span className="inline-flex items-center gap-2">
                {summary.hosting}
                {summary.simulated && <Chip tone="neutral">Simulated</Chip>}
              </span>
            }
          />
          <KeyValueRow label="Region" value={summary.region} />
        </KeyValueList>

        <div className="mt-2 flex items-center justify-between gap-3 border-t border-line pt-4">
          <span className="text-[14px] text-ink-mute">Monthly estimate</span>
          <span className="flex items-center gap-2 text-[14px] tnum">
            <span className="text-ink-mute">{money(currentUsd, { perMonth: true })}</span>
            <ArrowRight aria-label="to" className="h-3.5 w-3.5 text-ink-mute" />
            <span className="text-[15px] font-semibold text-ink">{money(afterUsd, { perMonth: true })}</span>
            <span className="text-ink-faint">est.</span>
          </span>
        </div>
      </section>

      <div className="mt-5 flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
        <LinkButton href={back} size="lg" className="sm:min-w-[104px]">
          Cancel
        </LinkButton>
        <Button
          variant="primary"
          size="lg"
          icon={<ArrowRight className="h-4 w-4" />}
          busy={busy}
          disabled={!!blocked}
          disabledReason={blocked}
          onClick={() => void submit()}
        >
          Request approval
        </Button>
      </div>
      <p className="mt-5 text-[13.5px] leading-6 text-ink-mute">{REVIEW_NOTE}</p>
      {blocked && <p className="mt-2 text-sm text-ink-mute">{blocked}</p>}
      {failure && <p role="alert" className="mt-2 text-sm text-err">{failure}</p>}
    </>
  );
}
