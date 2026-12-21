"use client";
/**
 * D3, per environment on the Deploys page: which management mode it runs in,
 * what a deploy does in that mode, what is still missing, and the one link to
 * the next step.
 *
 * Install-level facts (execution-plane readiness, what blocks the managed
 * platform for this caller) are computed by the server page and passed in as
 * `status`; nothing here is invented on the client. Connection facts come from
 * the shell's bootstrap payload, the same rows Settings shows.
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, CircleAlert, CircleCheck } from "lucide-react";
import type { CloudConnection, Environment, ManagementMode } from "@/lib/domain/types";
import { MANAGEMENT_MODES } from "@/lib/domain/management-modes";
import { ManualWorkspaceDownload } from "@/components/deploy/manual-workspace-download";
import { ManagementModeBadge, ManagementModeSelector } from "@/components/deploy/management-mode-selector";
import { isSimulatedProvider } from "@/components/cost/cost-provenance";
import { cx } from "@/lib/format";

/** One failing execution-plane check, already worded by the server. */
export interface ReadinessGap {
  id: string;
  label: string;
  detail: string;
  fix: string;
}

/** What the server page knows about this installation and this caller. */
export interface ModeServerStatus {
  /**
   * Execution-plane readiness for AWS. It names the installation's environment
   * variables, so only editors and admins see it (`visible: false` otherwise),
   * exactly like the Execution readiness page.
   */
  aws: { visible: false } | { visible: true; ready: boolean; checkedAt: string; failing: ReadinessGap[] };
  /** everything that stops this caller enabling the managed platform now; [] = nothing */
  managed: { blockers: string[] };
}

export interface ManagementModePanelProps {
  env: Environment;
  slug: string;
  projectId: string;
  connections: CloudConnection[];
  /** from the server page; undefined when it could not be read */
  status?: ModeServerStatus;
  /** why this caller cannot change the mode (role); undefined = can */
  changeDisabledReason?: string;
  onChanged?: (mode: ManagementMode) => void;
}

const linkClass = "ui-button inline-flex min-h-9 items-center gap-1.5 rounded-ctl px-3.5 text-[13px] font-medium";
const primaryLink = cx(linkClass, "bg-signal text-on-signal hover:bg-signal-strong");
const quietLink = cx(linkClass, "border border-line bg-bg2 text-ink hover:border-line-strong");

function Step({ ok, title, children }: { ok: boolean; title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-2.5" data-step-ok={ok}>
      {ok ? (
        <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-ok" aria-label="Done" />
      ) : (
        <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-label="Missing" />
      )}
      <div className="min-w-0 text-[13px] leading-relaxed">
        <p className="text-ink">{title}</p>
        {children ? <div className="mt-0.5 text-ink-mute">{children}</div> : null}
      </div>
    </li>
  );
}

export function ManagementModePanel({ env, slug, projectId, connections, status, changeDisabledReason, onChanged }: ManagementModePanelProps) {
  const mode = env.managementMode;
  const current = connections.find((c) => c.id === env.connectionId);
  const simulated = !current || isSimulatedProvider(current.provider);
  const through = current ? `${current.label}${simulated ? " (simulated, not billed)" : ""}` : "the Sandbox (simulated, not billed)";
  const rehearseHref = `/p/${slug}?env=${encodeURIComponent(env.id)}`;

  return (
    <section aria-labelledby="mode-panel-title" className="mb-6 rounded-card border border-line bg-bg1 p-4 sm:p-5" data-mode-panel={mode ?? "unset"}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="mode-panel-title" className="text-[15px] font-medium text-ink">How Zenith runs {env.name}</h2>
        <ManagementModeBadge mode={mode} />
      </div>
      <p className="mt-2 max-w-[75ch] text-[13px] leading-relaxed text-ink-mute">
        {mode
          ? <><span className="text-ink">On deploy:</span> {MANAGEMENT_MODES[mode].onDeploy}</>
          : <>No management mode is chosen yet. Deploys go through {through}. Choose Manual, Zenith-managed or Fully Zenith-managed below.</>}
      </p>

      {mode === "manual" && <ManualNext env={env} simulated={simulated} through={through} rehearseHref={rehearseHref} />}
      {mode === "zenith_managed" && <ZenithManagedNext env={env} connections={connections} current={current} status={status} through={through} />}
      {mode === "fully_managed" && <FullyManagedNext env={env} slug={slug} connections={connections} current={current} status={status} through={through} />}

      <details className="mt-4 border-t border-line pt-3" open={!mode}>
        <summary className="cursor-pointer text-[13px] font-medium text-ink">{mode ? "Change mode" : "Choose a mode"}</summary>
        <ManagementModeSelector
          className="mt-3"
          idPrefix={`mode-${env.id}`}
          value={mode}
          environment={{ id: env.id, name: env.name }}
          projectId={projectId}
          disabledReason={changeDisabledReason}
          onChanged={onChanged}
        />
      </details>
    </section>
  );
}

function ManualNext({ env, simulated, through, rehearseHref }: { env: Environment; simulated: boolean; through: string; rehearseHref: string }) {
  return (
    <div className="mt-4 space-y-3" data-next="manual">
      <div className="flex flex-wrap items-center gap-2">
        <ManualWorkspaceDownload environmentId={env.id} environmentName={env.name} />
      </div>
      <p className="max-w-[75ch] text-[12px] leading-relaxed text-ink-faint">
        Run it with your own credentials: <code className="font-mono">tofu init</code>, <code className="font-mono">tofu plan</code>, <code className="font-mono">tofu apply</code>. You keep the state file.
      </p>
      {simulated ? (
        <p className="flex flex-wrap items-center gap-2 text-[13px] text-ink-mute">
          <Link href={rehearseHref} className={quietLink}>Rehearse in sandbox</Link>
          <span>Zenith&apos;s Deploy button only rehearses on {through}; nothing reaches your cloud.</span>
        </p>
      ) : (
        <p className="text-[13px] text-ink-mute">In Manual mode Zenith does not deploy {env.name}, even though it points at {through}.</p>
      )}
    </div>
  );
}

function ZenithManagedNext({ env, connections, current, status, through }: {
  env: Environment; connections: CloudConnection[]; current: CloudConnection | undefined; status?: ModeServerStatus; through: string;
}) {
  const aws = connections.filter((c) => c.provider === "aws" && !c.revokedAt);
  const healthy = aws.find((c) => c.status === "healthy");
  const pointed = current?.provider === "aws";
  const readiness = status?.aws;
  return (
    <div className="mt-4 space-y-3" data-next="zenith_managed">
      <ul className="space-y-2.5">
        <Step ok={!!healthy} title={healthy ? `AWS connection ${healthy.label} is verified.` : aws.length ? `AWS connection ${aws[0].label} is ${aws[0].status}, not verified yet.` : "No AWS connection yet."}>
          {!healthy && "Create the observe and deploy IAM roles in your account, then verify them."}
        </Step>
        <Step ok={pointed} title={pointed ? `${env.name} deploys through ${current!.label}.` : `${env.name} still deploys through ${through}.`}>
          {!pointed && "Once the AWS connection is verified, point the environment at it in Settings → Environments."}
        </Step>
        {!status ? (
          <Step ok={false} title="This installation's execution readiness could not be read.">Reload the page, or open Execution readiness.</Step>
        ) : readiness && !readiness.visible ? (
          <Step ok={false} title="Execution readiness is shown to editors and admins only.">It names this installation&apos;s settings. Ask an editor or admin to check it.</Step>
        ) : readiness && readiness.visible && readiness.ready ? (
          <Step ok title="The execution plane is ready for AWS." />
        ) : readiness && readiness.visible ? (
          <Step ok={false} title={`The execution plane is not ready: ${readiness.failing.length} check${readiness.failing.length === 1 ? "" : "s"} failing.`}>
            <ul className="mt-1 space-y-1.5" aria-label="Missing from execution readiness">
              {readiness.failing.map((gap) => (
                <li key={gap.id} data-readiness-gap={gap.id}>
                  <span className="text-ink">{gap.label}</span>: {gap.detail} <span className="text-ink-faint">Fix: {gap.fix}</span>
                </li>
              ))}
            </ul>
          </Step>
        ) : null}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Link href="/platform/connections/aws" className={healthy ? quietLink : primaryLink}>
          {healthy ? "Manage AWS roles" : "Connect AWS roles"} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
        <Link href="/platform/readiness?provider=aws" className={quietLink}>Execution readiness</Link>
      </div>
    </div>
  );
}

function FullyManagedNext({ env, slug, connections, current, status, through }: {
  env: Environment; slug: string; connections: CloudConnection[]; current: CloudConnection | undefined; status?: ModeServerStatus; through: string;
}) {
  const managed = connections.find((c) => c.provider === "zenith" && !c.revokedAt);
  const pointed = current?.provider === "zenith";
  const blockers = status?.managed.blockers ?? [];
  return (
    <div className="mt-4 space-y-3" data-next="fully_managed">
      <ul className="space-y-2.5">
        {managed ? (
          <Step ok={managed.status === "healthy"} title={`The managed platform is enabled for this workspace (${managed.status}).`}>
            {managed.status !== "healthy" && "Run Check on it in Settings → Connections."}
          </Step>
        ) : !status ? (
          <Step ok={false} title="Whether you can enable the managed platform could not be read.">Reload the page.</Step>
        ) : blockers.length ? (
          <Step ok={false} title="The managed platform cannot be enabled yet.">
            <ul className="mt-1 space-y-1.5" aria-label="What is needed for the managed platform">
              {blockers.map((b) => <li key={b} data-managed-blocker>{b}</li>)}
            </ul>
          </Step>
        ) : (
          <Step ok={false} title="The managed platform is not enabled yet.">Nothing blocks you: enable it in Settings → Connections.</Step>
        )}
        <Step ok={pointed} title={pointed ? `${env.name} deploys on the managed platform.` : `${env.name} still deploys through ${through}.`}>
          {!pointed && "Once the managed platform is enabled, point the environment at it in Settings → Environments."}
        </Step>
      </ul>
      <div className="flex flex-wrap gap-2">
        <Link href={`/p/${slug}/settings#connections`} className={managed && pointed ? quietLink : primaryLink}>
          {managed ? "Open Connections" : "Use the managed platform"} <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
