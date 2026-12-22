"use client";
/**
 * 08's right column: the selected deployment. "Revision N · ● Live" with
 * View logs, its message and timing, the impact box, the three deployment
 * steps (Build / Deploy / Verify over the engine's four phases), and links to
 * the metrics marker and the full deployment page.
 *
 * Only an active, scoped attempt streams session output. Finished attempts
 * link their own durable journal; past events cannot be inferred from a live buffer.
 * Approve, cancel and roll back are not drawn in the design but stay here as
 * secondary controls, gated by the caller's role.
 */
import { useEffect, useRef, useState } from "react";
import {useHistorySession} from "./use-history-session";
import {holdRecordState,holdTitle} from "@/lib/view/held-release-state";
import {scopedAttempt} from "@/lib/view/history-attempt-scope";
import {reviewRecordId} from "@/lib/view/overview-record-scope";
import Link from "next/link";
import { ChartLine, GitCompare } from "lucide-react";
import type { Deployment, Environment } from "@/lib/domain/types";
import { RecoveryDisclosure } from "@/components/deploy/run/recovery-signal";
import { AttemptTargetReceipt, SelectedAttemptReceipt } from "./selected-attempt-receipt";
import { attemptRequestedTarget, currentConfiguredTarget } from "@/lib/view/recorded-deployment-target";
import { manifestScopeLabel } from "@/lib/view/service-config-comparison";
import { deployPhases } from "@/lib/view/deploy-phases";
import { deploymentTiming } from "@/lib/view/deploys-history";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { LogViewer } from "@/components/ui/log-viewer";
import { StatusBadge } from "@/components/ui/status-badge";
import { Step, StepList } from "@/components/ui/step-list";
import { useShell } from "@/components/shell/shell-context";
import { useProjectDataOptional } from "@/components/shell/project-context";
import { roleAllows, roleReason, useRequiredRole } from "@/components/deploy/caller-role";
import { ActionConfirm } from "@/components/screens/shared";
import { isDeploymentRehearsal } from "@/lib/view/deployment-result";
import { rehearsalRunId } from "@/lib/view/serving-address";
import { OutputRow } from "./output-row";
import { ImpactStats, useImpactHeadline } from "./impact-stats";
import { buildProjectHref } from "@/components/shell/use-project-href";
import { releaseLinks } from "@/components/deploy/run/release-links";
import { LinkButton } from "./link-button";
import { deploymentBadge, isLive } from "./status";
import { useOperationApprovalRoute } from "@/components/deploy/operation-review";


/** "4s", "28s", "1m 12s" — the step rows' trailing duration. */
export function shortDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return "<1s";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

export interface DeploymentDetailProps {
  snapshot: Deployment;
  envName: string;
  isProd: boolean;
  environmentId: string;
  currentEnvironment?: Environment;
  connectionId: string;
  projectId: string | undefined;
  slug: string;
  revisionNumbers: Map<string, number>;
  /** revision id → its message ("Scaled api from 1 to 3 instances") */
  revisionMessages?: Map<string, string>;
  /** this deployment put the environment's running revision there */
  liveRelease?: boolean;
  /** Environment pointer, distinct from the selected (possibly failed) release. */
  recordedRevisionId?: string | null;
  /** today's running estimate for the environment, for the live release's before → after */
  currentMonthlyUsd?: number;
  /** pricing provenance for the estimate's tooltip */
  pricingLabel?: string;
  openRunLog?: boolean;
  onChanged: () => void;
}

export function DeploymentDetail(props:DeploymentDetailProps) {
  const {boot,error}=useShell(), {projectId,environmentId,snapshot}=props;
  const actor=boot?.user?.id??(boot?.auth?.configured===false?"local":undefined);
  const row=projectId?scopedAttempt(snapshot,projectId,environmentId,boot?.workspace?.id):undefined;
  if(error||!row||!reviewRecordId(boot?.workspace?.id)||!reviewRecordId(actor)||!["admin","editor","viewer"].includes(boot?.role??""))
    return <p role="status" className="text-sm text-ink-mute">This deployment record is unavailable.</p>;
  if(row.executionProtocol==="explicit-v1")
    return <ExplicitHistoryEntry deployment={row} slug={props.slug} workspaceId={boot.workspace.id} signedIn={boot.auth?.configured===true && reviewRecordId(boot.user?.id)}/>;
  if(row.guidedReviewHeld===true){
    const state=holdRecordState(row);
    return <section aria-label="Local release record" className="rounded-card border border-line p-5">
      <h2 className="text-lg font-semibold">{holdTitle[state]}</h2>
      <p className="my-3 text-sm text-ink-mute">{state==="uncertain"?"The stored records disagree. No live release is confirmed.":"This is a reservation record, not a deployment run."}</p>
      <Link href={releaseLinks(props.slug,environmentId,row.id).details} className="text-sm font-medium underline">Open local hold details</Link>
    </section>;
  }
  return <ScopedDeploymentDetail key={JSON.stringify([boot.workspace.id,actor,boot.role,projectId,environmentId,row.id,row.revisionId,row.operationId,row.createdAt])} {...props} snapshot={row}/>;
}

/** This index cannot authorize a legacy action or attest to a release. Read the signed, scoped record at its canonical destination. */
function ExplicitHistoryEntry({deployment:d,slug,workspaceId,signedIn}:{deployment:Deployment;slug:string;workspaceId:string;signedIn:boolean}) {
  const project=useProjectDataOptional();
  if(!signedIn || !project || project.project.id!==d.projectId || project.project.workspaceId!==workspaceId ||
     project.project.slug!==slug || !reviewRecordId(slug) || project.selectedEnvId!==d.environmentId ||
     project.environments.filter(e=>e.id===d.environmentId && e.projectId===d.projectId).length!==1)
    return <p role="status" className="text-sm text-ink-mute">This deployment record is unavailable.</p>;
  return <section aria-label="AWS release record" className="rounded-card border border-line p-5">
    <h2 className="text-lg font-semibold">AWS release</h2>
    <p className="my-3 text-sm text-ink-mute">Open the release record to check its status, evidence and available actions.</p>
    <Link prefetch={false} href={releaseLinks(slug,d.environmentId,d.id).details} className="text-sm font-medium underline">Open release details</Link>
  </section>;
}

function ScopedDeploymentDetail({
  snapshot,
  envName,
  isProd,
  environmentId,
  connectionId,
  projectId,
  slug,
  revisionNumbers,
  revisionMessages,
  liveRelease = false,
  recordedRevisionId,
  currentEnvironment,
  currentMonthlyUsd,
  pricingLabel,
  openRunLog = false,
  onChanged,
}: DeploymentDetailProps) {
  const { boot } = useShell();
  const approveRole = useRequiredRole("deploy.approve", "admin");
  const cancelRole = useRequiredRole("deploy.cancel", "editor");
  const rollbackRole = useRequiredRole("deploy.rollback", "editor");
  const {dep,lines,connected}=useHistorySession(snapshot,onChanged);
  const [confirm, setConfirm] = useState<null | "approve" | "cancel" | "rollback">(null);

  const revisionNumber = revisionNumbers.get(snapshot.revisionId);
  const links = releaseLinks(slug, environmentId, snapshot.id, revisionNumber);
  const logDisclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!openRunLog || !logDisclosure.current) return;
    logDisclosure.current.open = true;
    logDisclosure.current.scrollIntoView?.({ block: "start" });
  }, [snapshot.id, openRunLog]);

  const head = useImpactHeadline(snapshot.projectId, snapshot.revisionId, snapshot.previousRevisionId, dep.status!=="failed"&&dep.status!=="cancelled");
  const scope = { projectId, environmentId };
  const approvalDeployment = dep.id === snapshot.id && dep.operationId === snapshot.operationId && dep.revisionId === snapshot.revisionId ? dep : undefined;
  const approvalRoute = useOperationApprovalRoute(approvalDeployment, { workspaceId: boot?.workspace?.id, projectId, environmentId });
  const inlineApproval = approvalRoute.kind === "legacy" || approvalRoute.kind === "initial";
  const live = isLive(dep.status);
  // A live release is only "Live" while it is still the one that landed.
  const badge = deploymentBadge(dep, liveRelease && dep.status === "succeeded");
  const previousNumber = dep.previousRevisionId
    ? revisionNumbers.get(dep.previousRevisionId)
    : undefined;
  const title = `Revision ${revisionNumber ?? "?"}`;
  const message = revisionMessages?.get(dep.revisionId) || dep.changeSummary;
  const timing = deploymentTiming(dep);
  const phases = deployPhases(dep, { rollback: dep.status === "rolling_back" || dep.status === "rolled_back" });
  // "What changed" is the diff between the revision this replaced and the one
  // it deployed — the Revisions screen already renders exactly that.
  const changedHref = buildProjectHref(slug, "revisions", {
    env: environmentId,
    ...(dep.previousRevisionId ? { compare: `${dep.previousRevisionId},${dep.revisionId}` } : { view: dep.revisionId }),
  });
  // Only the sandbox hands out addresses nothing answers on. `undefined` until
  // the workspace payload lands — unknown is not "real".
  const connection = boot?.connections.find((c) => c.id === connectionId);
  const envSimulated = connection ? connection.provider === "sandbox" : undefined;
  const simulated = isDeploymentRehearsal(dep, connection?.provider);
  const canCancel = roleAllows(boot, cancelRole);
  const canRollback = roleAllows(boot, rollbackRole);
  const rollbackLabel = `Roll back to Revision ${previousNumber ?? "?"}`;

  const stopped = dep.status === "failed" || dep.status === "cancelled";
  if (stopped) {
    const requested = attemptRequestedTarget(dep, boot?.workspace?.id, projectId, environmentId);
    const current = currentConfiguredTarget({workspaceId:boot?.workspace?.id, projectId, environmentId,
      environment:currentEnvironment, connections:boot?.connections ?? []});
    const recorded = recordedRevisionId === null ? null : recordedRevisionId ? revisionNumbers.get(recordedRevisionId) : undefined;
    const revKnown = typeof revisionNumber === "number" && Number.isSafeInteger(revisionNumber) && revisionNumber > 0;
    const compares = revKnown && typeof previousNumber === "number" && previousNumber > 0 && previousNumber !== revisionNumber;
    const revisionHref = compares ? changedHref : buildProjectHref(slug, "revisions", {env:environmentId, view:dep.revisionId});
    const quietLink = "inline-flex min-h-8 min-w-0 items-center gap-1.5 rounded-ctl text-[13px] font-medium text-ink-mute underline decoration-line-strong underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
    return <div className="min-w-0 space-y-4" data-selected-attempt>
      <SelectedAttemptReceipt deployment={dep} phases={phases} environment={envName} isProd={isProd}
        revision={revisionNumber} recordedRevision={recorded} requested={requested} journal={links.journal} recovery={links.recovery}/>
      <div className="min-w-0">
        <AttemptTargetReceipt requested={requested} current={current}/>
        <div className="border-b border-line py-1.5">
          <RecoveryDisclosure label="Revision changes & cost"><ImpactStats historicalOnly deployment={dep} head={{state:"ready",headline:undefined}} live={false}/></RecoveryDisclosure>
        </div>
      </div>
      <nav aria-label="Related deployment records" className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1">
        {revKnown && <Link className={quietLink} href={revisionHref}><GitCompare size={14} aria-hidden="true"/>{compares?"Compare revision ":"View revision "}{revisionNumber}</Link>}
        <Link className={quietLink} href={links.metrics}><ChartLine size={14} aria-hidden="true"/>Current {manifestScopeLabel(envName,"environment")} metrics</Link>
      </nav>
    </div>;
  }
  const impact = (<ImpactStats
        deployment={dep}
        head={head}
        live={liveRelease && dep.status === "succeeded"}
        currentMonthlyUsd={currentMonthlyUsd}
        pricingLabel={pricingLabel}
        hosting={connection?.label}
        simulated={envSimulated}
      />);
  return (
    <div className="space-y-6">
      <header>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <h2 className="text-[24px] font-semibold leading-8 tracking-[-0.01em] text-ink">{title}</h2>
            <StatusBadge variant="soft" tone={badge.tone}>{badge.label}</StatusBadge>
            {live && (
              <Chip tone={connected ? "signal" : "warn"}>
                {connected ? "streaming" : "reconnecting"}
              </Chip>
            )}
            {isProd && <Chip tone="prod">production</Chip>}
          </div>
          <LinkButton href={links.logs} arrow>
            {links.logsLabel}
          </LinkButton>
        </div>
        <p className="mt-4 break-words text-[17px] font-medium leading-6 text-ink">{message}</p>
        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[14px] leading-6 text-ink-mute">
          {timing.when && <span>{timing.when}</span>}
          {timing.took && (
            <>
              <span aria-hidden="true" className="text-ink-faint">·</span>
              <span>{timing.took}</span>
            </>
          )}
          {message !== dep.changeSummary && (
            <>
              <span aria-hidden="true" className="text-ink-faint">·</span>
              <span className="break-words">{dep.changeSummary}</span>
            </>
          )}
          {simulated && (
            <Chip title="This deployment ran on the Sandbox: execution and outputs are simulated and do not verify real infrastructure.">
              simulated
            </Chip>
          )}
        </p>
      </header>

      {impact}

      {dep.status === "awaiting_approval" && (
        <Card
          prod={isProd}
          title="This deployment is waiting for you"
          subtitle={`${envName} requires approval before anything is applied. Nothing has changed yet.`}
        >
          <div className="flex flex-wrap gap-2">
            {approvalRoute.kind === "plan" ? <Link href={approvalRoute.href}
              className="ui-button inline-flex h-9 items-center justify-center rounded-ctl border border-control-line bg-bg2 px-3 text-[13px] font-medium text-ink hover:border-line-strong hover:bg-inset">
              Review platform plan
            </Link> : approvalRoute.kind === "unavailable" ? <div className="space-y-2">
              <p role="status" className="text-[13px] text-ink-mute">{approvalRoute.loading ? "Loading the current platform approval." : "Platform approval is unavailable. Reload its current state before deciding."}</p>
              <Button variant="quiet" onClick={approvalRoute.refresh}>Reload approval</Button>
            </div> : <Button
              variant="primary"
              onClick={() => setConfirm("approve")}
              disabled={!roleAllows(boot, approveRole)}
              disabledReason={roleReason(boot, approveRole, "Approving a deployment")}
            >
              Approve and apply
            </Button>}
            <Button
              variant="quiet"
              onClick={() => setConfirm("cancel")}
              disabled={!canCancel}
              disabledReason={roleReason(boot, cancelRole, "Cancelling a deployment")}
            >
              Cancel deployment
            </Button>
          </div>
        </Card>
      )}

      <section aria-labelledby={`steps-${dep.id}`}>
        <h3 id={`steps-${dep.id}`} className="mb-6 text-[19px] font-semibold leading-7 text-ink">
          Deployment steps
        </h3>
        <StepList variant={live ? "numbered" : "check"} label="Deployment steps">
          {phases.map((p) => (
            <Step
              key={p.key}
              state={p.state}
              title={p.label}
              description={p.subtitle}
              meta={p.durationMs !== undefined ? shortDuration(p.durationMs) : undefined}
            />
          ))}
        </StepList>
      </section>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <LinkButton
          variant="link"
          href={links.metrics}
          icon={<ChartLine className="h-4 w-4" aria-hidden="true" />}
          arrow
        >
          View current {envName} metrics
        </LinkButton>
        <LinkButton variant="link" href={links.details} arrow>
          Open deployment
        </LinkButton>
      </div>

      {/* Not drawn in the design; the real controls stay, quietly. */}
      <div className="flex flex-wrap items-center gap-2 border-t border-line pt-5">
          <Link
            href={changedHref}
            className="ui-button inline-flex h-8 items-center justify-center gap-1.5 rounded-ctl border border-control-line bg-bg2 px-2.5 text-[13px] font-medium text-ink hover:border-line-strong hover:bg-inset"
            title={previousNumber ? `Diff Revision ${previousNumber} against Revision ${revisionNumber ?? "?"}` : `Show Revision ${revisionNumber ?? "?"} — the first revision this environment ran`}
          >
            <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
            {dep.previousRevisionId ? "What changed" : "View revision"}
          </Link>
          {/* A good deployment can still be the one you want to undo. */}
          {dep.status === "succeeded" && dep.previousRevisionId && previousNumber !== undefined && recordedRevisionId === dep.revisionId && dep.executor === "workflow" && <LinkButton href={links.recovery}>Review rollback</LinkButton>}
          {dep.status === "succeeded" && dep.previousRevisionId && dep.executor !== "workflow" && (
            <Button
              variant="quiet"
              size="sm"
              onClick={() => setConfirm("rollback")}
              disabled={!canRollback}
              disabledReason={roleReason(boot, rollbackRole, "Rolling back")}
              title={`Deploy Revision ${previousNumber ?? "?"} — what ${envName} ran before this — as a new deployment`}
            >
              {rollbackLabel}
            </Button>
          )}
          {live && dep.status !== "awaiting_approval" && (
            <Button
              variant="quiet"
              size="sm"
              onClick={() => setConfirm("cancel")}
              disabled={!canCancel}
              disabledReason={roleReason(boot, cancelRole, "Cancelling a deployment")}
            >
              Cancel deployment
            </Button>
          )}
      </div>

      {dep.outputs.length > 0 && (
        <Card
          title="Outputs"
          subtitle="Values returned by this deployment. Historical addresses may have changed in a later deployment; simulated outputs remain labeled."
          padded={false}
        >
          <ul>
            {dep.outputs.map((o) => (
              <OutputRow key={o.key} output={o} envSimulated={envSimulated} deploymentId={rehearsalRunId(dep)} />
            ))}
          </ul>
        </Card>
      )}

      {live ? <details ref={logDisclosure} id="deployment-log" className="group scroll-mt-6 border-t border-line pt-5" open={live || openRunLog || undefined}>
        <summary className="cursor-pointer list-none text-[15px] font-semibold text-ink marker:hidden [&::-webkit-details-marker]:hidden">
          <span className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="inline-block text-ink-mute transition-transform group-open:rotate-90">›</span>
            Live session output
          </span>
        </summary>
        <div className="mt-4">
          <LogViewer
            lines={lines}
            height={340}
            label={`Live session output for Revision ${revisionNumber ?? "?"} on ${envName}`}
            downloadName={`${envName}-r${revisionNumber ?? "x"}-deploy.log`}
            emptyMessage={
              live
                ? "Waiting for the first event."
                : "No streamed events in this view."
            }
          />
          <div className="mt-2"><LinkButton variant="link" href={links.journal}>Open recorded journal</LinkButton></div>
        </div>
      </details> : <div id="deployment-log" className="border-t border-line pt-4"><LinkButton variant="link" href={links.journal}>Open recorded run journal</LinkButton></div>}

      {inlineApproval && <ActionConfirm
        open={confirm === "approve"}
        onClose={() => setConfirm(null)}
        actionId="deploy.approve"
        input={{ deploymentId: dep.id }}
        scope={scope}
        title="Approve this deployment"
        description={`It starts changing ${envName} immediately.`}
        confirmLabel="Approve and apply"
        onDone={onChanged}
      />}
      <ActionConfirm
        open={confirm === "cancel"}
        onClose={() => setConfirm(null)}
        actionId="deploy.cancel"
        input={{ deploymentId: dep.id }}
        scope={scope}
        title="Cancel this deployment"
        confirmLabel="Cancel deployment"
        danger
        onDone={onChanged}
      />
      <ActionConfirm
        open={confirm === "rollback"}
        onClose={() => setConfirm(null)}
        actionId="deploy.rollback"
        // The revision THIS deployment replaced — not whatever the environment
        // happens to have replaced most recently.
        input={{ environmentId, toRevisionId: dep.previousRevisionId }}
        scope={scope}
        title={`Roll ${envName} back${previousNumber ? ` to Revision ${previousNumber}` : ""}`}
        description="Runs as a normal deployment, with its own steps and logs. It restores the system definition; data stays where it is."
        confirmLabel="Roll back"
        danger
        typeToConfirm={isProd ? envName : undefined}
        onDone={onChanged}
      />
    </div>
  );
}
