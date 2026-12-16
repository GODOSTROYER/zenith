"use client";
/**
 * A deployment waiting for approval (not drawn: the design has no approval
 * state on this page). Nothing has changed yet, so it says that, shows the
 * steps that will run, and offers the real `deploy.approve` to roles that may
 * approve — or the platform plan when the operation is workflow-run — plus
 * the real `deploy.cancel`. The approve wiring is the Deploys rail's
 * (`deployment-detail.tsx`), unchanged.
 */
import { useState } from "react";
import Link from "next/link";
import { ShieldCheck } from "lucide-react";
import type { Deployment } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { PageLayout } from "@/components/flow/page-layout";
import { ActionConfirm } from "@/components/screens/action-confirm";
import { useShell } from "@/components/shell/shell-context";
import { useOperationApprovalRoute } from "@/components/deploy/operation-review";
import { DeploySteps } from "@/components/deploy/run/deploy-steps";
import { LiveRevisionBar } from "@/components/deploy/run/live-revision-bar";
import type { ReleaseFacts } from "@/components/deploy/run/use-release-facts";
import { cx } from "@/lib/format";
import { CancelControl, useGate } from "./controls";

export interface ApprovalViewProps {
  deployment: Deployment;
  facts: ReleaseFacts;
  onChanged: () => void;
}

export function ApprovalView({ deployment, facts, onChanged }: ApprovalViewProps) {
  const { boot } = useShell();
  const approveGate = useGate("deploy.approve", "admin", "Approving a deployment");
  const cancelGate = useGate("deploy.cancel", "editor", "Cancelling a deployment");
  const [confirm, setConfirm] = useState(false);
  const route = useOperationApprovalRoute(deployment, {
    workspaceId: boot?.workspace?.id,
    projectId: facts.projectId,
    environmentId: deployment.environmentId,
  });
  const inline = route.kind === "legacy" || route.kind === "initial";
  const n = facts.revisionNumber;
  return (
    <PageLayout width="view">
      <header className="mb-10 min-w-0 sm:mb-14">
        <h1 className="text-[24px] font-semibold leading-tight tracking-[-0.01em] text-ink sm:text-[32px]">
          {n !== undefined ? `Revision ${n} is waiting for approval` : "Waiting for approval"}
        </h1>
        <p className="mt-3 flex flex-wrap items-center gap-x-2 text-[14px] text-ink-mute">
          <span>{facts.envName}</span>
          <span aria-hidden="true" className="text-ink-faint">/</span>
          <span className="[overflow-wrap:anywhere]">{facts.title}</span>
        </p>
      </header>
      <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[390px_minmax(0,1fr)] lg:gap-[62px]">
        <DeploySteps deployment={deployment} variant="live" />
        <section
          aria-label="Approval"
          className={cx("min-w-0 rounded-card border bg-bg2 p-5 sm:p-7", facts.isProd ? "border-prod/50" : "border-line")}
        >
          <div className="flex items-start gap-3">
            <ShieldCheck aria-hidden="true" className={cx("mt-0.5 h-5 w-5 shrink-0", facts.isProd ? "text-prod" : "text-info")} />
            <div className="min-w-0">
              <h2 className="text-[16px] font-semibold text-ink">{facts.envName} needs an approval first</h2>
              <p className="mt-1.5 text-[14px] leading-6 text-ink-mute">
                Nothing has been applied yet. Once it is approved, the steps on the left run in order and traffic
                switches only after the health checks pass.
              </p>
            </div>
          </div>
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-line pt-5">
            {route.kind === "plan" ? (
              <Link
                href={route.href}
                className="ui-button inline-flex h-10 items-center justify-center rounded-ctl border border-control-line bg-bg2 px-4 text-[14px] font-medium text-ink hover:border-line-strong hover:bg-inset"
              >
                Review platform plan
              </Link>
            ) : route.kind === "unavailable" ? (
              <div className="space-y-2">
                <p role="status" className="text-[13px] text-ink-mute">
                  {route.loading ? "Loading the current platform approval." : "Platform approval is unavailable. Reload its current state before deciding."}
                </p>
                <Button variant="quiet" onClick={route.refresh}>
                  Reload approval
                </Button>
              </div>
            ) : (
              <Button
                variant={facts.isProd ? "danger" : "primary"}
                disabled={!approveGate.allowed}
                disabledReason={approveGate.reason}
                onClick={() => setConfirm(true)}
              >
                Approve and apply
              </Button>
            )}
            <CancelControl
              deploymentId={deployment.id}
              environmentId={deployment.environmentId}
              projectId={facts.projectId}
              gate={cancelGate}
              label="Cancel deployment"
              variant="quiet"
              onDone={onChanged}
            />
          </div>
        </section>
      </div>
      <LiveRevisionBar
        className="mt-14"
        liveRevisionNumber={facts.liveNumber}
        sentence="Nothing changes until this deployment is approved."
        address={facts.address}
      />
      {inline && (
        <ActionConfirm
          open={confirm}
          onClose={() => setConfirm(false)}
          actionId="deploy.approve"
          input={{ deploymentId: deployment.id }}
          scope={{ projectId: facts.projectId, environmentId: deployment.environmentId }}
          title="Approve this deployment"
          description={`It starts changing ${facts.envName} immediately.`}
          confirmLabel="Approve and apply"
          onDone={onChanged}
        />
      )}
    </PageLayout>
  );
}
