"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { PageLayout } from "@/components/flow/page-layout";
import { PageHeader } from "@/components/screens/page-header";
import { SimulatedChip } from "@/components/screens/badges";
import { useRefreshAfterAction } from "@/components/screens/use-run-action";
import { useProjectData } from "@/components/shell/project-context";
import { requiredRoleOf, useShell } from "@/components/shell/shell-context";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { roleShortfall } from "@/lib/domain/roles";
import { requestDeploymentApproval } from "@/lib/client/team-access-approvals";
import { onlyPinnedCommit } from "@/lib/view/observed-operations";
import { NoEnvironment, ReleaseSkeleton } from "../readiness/_shared/states";
import { LinkButton } from "../readiness/_shared/link-button";
import { ReferenceIcon } from "../readiness/_shared/reference-icon";
import { useRelease } from "../readiness/_shared/use-release";

/**
 * Screen 49, Request approval. Use the standalone local Sandbox request,
 * never deploy.apply: a policy change must not start a deployment.
 */
export function ApprovalScreen() {
  const r = useRelease();
  const { catalog } = useShell();
  const { deployments } = useProjectData();
  const refresh = useRefreshAfterAction();
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  const back = r.href("draft/readiness");
  const router = useRouter();
  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape" && !event.defaultPrevented) router.push(back); };
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [back, router]);

  if (!r.env) return <NoEnvironment title="Request approval" />;
  const env = r.env;
  const shortfall = roleShortfall(requiredRoleOf(catalog, "deploy.requestApproval", "editor"), r.role, "Requesting approval");
  const connection = r.boot?.connections.find(c => c.id === env.connectionId && c.workspaceId === r.boot?.workspace.id);
  const blocked = !env.policies.approvalRequired ? `${r.envName} doesn't require approval. Review the deployment checks instead.` :
    shortfall ?? (r.changeCount === 0 ? "There are no changes to request approval for." :
      connection?.provider !== "sandbox" || connection.status === "disconnected"
        ? "Standalone requests currently need a connected local Sandbox environment." : undefined);
  const submit = async () => {
    if (blocked || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFailure(undefined);
    const result = await requestDeploymentApproval(r.projectId, env.id, {
      reviewedManifestHash: r.data.manifestHash,
      reviewedRevisionId: env.deployedRevisionId ?? null,
      reviewedConnectionId: env.connectionId,
    });
    if (!result.ok || result.data.status !== "awaiting_approval" || !result.data.deploymentId) {
      setFailure(result.ok ? "The approval was not confirmed. Inspect the approval list before retrying." : [result.message, result.fix].filter(Boolean).join(" "));
      submitting.current = false;
      setBusy(false);
      return;
    }
    refresh();
    router.push(r.href(`deploys/${encodeURIComponent(result.data.deploymentId)}`));
  };
  const commit = onlyPinnedCommit(r.working ?? r.data.project.workingManifest);
  const pending = deployments.find(d => d.environmentId === env.id && d.status === "awaiting_approval");
  return <PageLayout width="narrow">
    <PageHeader back={{href:back, label:"Back"}} secondaryActions={<span className="inline-flex items-center gap-2 text-[13px] text-ink-mute"><ReferenceIcon name="shield" />{r.envName}</span>}
      title="Request approval" meta={env.policies.approvalRequired ? `A workspace admin can approve this release for ${r.envName}.` : `${r.envName} doesn't require approval.`} className="mb-6 sm:mb-6" />
    {!r.estimate || !r.step ? <ReleaseSkeleton label="Loading the approval request" /> : <>
      <section aria-label="Release approval summary" className="rounded-card border border-line bg-bg2 p-5 sm:p-6">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h2 className="flex min-w-0 items-center gap-2 text-[18px] font-semibold text-ink"><ReferenceIcon name="branch" />{r.data.project.name}</h2>
          <Chip tone="neutral"><span className="inline-flex items-center gap-1.5"><ReferenceIcon name="count-dot" />{r.changeCount} {r.changeCount === 1 ? "change" : "changes"}</span></Chip>
        </div>
        <dl className="space-y-3 py-3 text-[14px]">
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Requested by</dt><dd className="text-right font-medium text-ink">{r.boot?.user?.name ?? (r.boot?.auth.configured ? "Not signed in" : "Demo user")}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Current release</dt><dd className="text-right font-medium text-ink">{r.step.current === null ? "Not deployed" : `Revision ${r.step.current}`}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Source commit</dt><dd className={commit ? "font-mono text-ink" : "text-ink-mute"}>{commit?.sha.slice(0, 10) ?? "Not recorded"}</dd></div>
        </dl>
        <ul aria-label="Draft changes" className="border-t border-line">
          {r.rows.map(row => <li key={row.key} className="flex items-center justify-between gap-4 border-b border-line py-3">
            <div className="min-w-0"><p className="break-words text-[15px] font-semibold text-ink">{row.name}</p><p className="text-[13px] text-ink-mute">{row.target ?? row.what}</p></div>
            <span className="shrink-0 text-[14px] font-medium tabular-nums text-ink">{row.price}</span>
          </li>)}
        </ul>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[14px]">
          <span className="text-ink-mute">Monthly estimate {r.estimate.simulated && <SimulatedChip />}</span>
          <span className="inline-flex items-center gap-2 tabular-nums"><span className="text-ink-mute">{r.estimate.current}</span><ReferenceIcon name="estimate-arrow" /><strong>{r.estimate.after}</strong></span>
        </div>
      </section>
      <div className="mt-4 flex flex-wrap justify-end gap-2.5"><LinkButton href={back} className="min-w-24">Cancel</LinkButton>
        <Button variant="primary" icon={<ReferenceIcon name="request-arrow" />} busy={busy} disabled={Boolean(blocked)} disabledReason={blocked}
          onClick={() => void submit()}>Request approval</Button></div>
      <p className="mt-3 text-[13px] leading-5 text-ink-mute">{blocked || "Approval applies once. Changes to the draft or access require a new review."}</p>
      {failure && <p role="alert" className="mt-3 rounded-ctl border border-line px-3 py-2 text-[13px] text-err">{failure}</p>}
      {pending && <Link href={r.href(`deploys/${encodeURIComponent(pending.id)}`)} className="mt-3 inline-block text-sm font-semibold text-signal-text hover:underline">View existing approval request →</Link>}
    </>}
  </PageLayout>;
}
