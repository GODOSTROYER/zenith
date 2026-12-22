"use client";
import { useEffect, useRef, useState } from "react";
import { CircleCheck, CircleDashed, CircleHelp, Eye, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";

type Owner = "customer-owned" | "zenith-managed";
type Report = { owner: Owner | null; reason: string };
type Copy = readonly [heading: string, detail: string];
const copy: Readonly<Record<string, Copy>> = {
  choose_aws_ownership: ["No host selected", "Choose your AWS account or Zenith Managed in environment settings."],
  managed_aws_runtime_not_bound: ["Workload account unconfirmed", "Zenith’s managed runtime is not a confirmed AWS workload account."],
  explicit_aws_region_required: ["Region needed", "Set an AWS region for this environment."],
  verified_aws_connection_required: ["Connection needs review", "Verify the AWS connection for this region in Connections."],
  ownership_evidence_unavailable: ["Records unavailable", "Zenith could not read independent ownership records."],
  current_ownership_evidence_required: ["Review needed", "No current review links this environment and its AWS connection."],
  ambiguous_ownership_evidence: ["Conflicting reviews", "An operator needs to reconcile the current records."],
  identity_only_not_deployable: ["Ownership records match", "Identity only. AWS permissions, runtime and deployment are untested."],
  invalid_policy: ["Policy unavailable", "Ask an operator to review the AWS ownership policy."],
  invalid_scope: ["Scope incomplete", "The review must name this workspace, project and environment."],
  invalid_reviewed_target: ["Target missing", "Record the AWS target in the ownership review."],
  scope_mismatch: ["Scopes differ", "The saved records point to different environments."],
  binding_mismatch: ["Connection changed", "Review the current connection before using this target."],
  managed_target_not_enabled: ["Target unavailable", "The recorded account is not an enabled Zenith Managed target."],
  environment_binding_mismatch: ["Targets differ", "The review does not match this environment and connection."],
  binding_unavailable: ["Binding unavailable", "Recheck the connection before reviewing the target again."],
  region_not_enabled: ["Region unavailable", "Choose a region permitted by the private beta policy."],
  account_not_allowed: ["Account not allowed", "Use a workload account permitted for this hosting mode."],
};
const idle: Copy = ["Not checked", "Compare saved records without contacting AWS."];
const failed: Copy = ["Check unavailable", "Refresh your workspace session and try again."];
const generic: Copy = ["Ownership unconfirmed", "Review the environment and its AWS connection."];

// Treat identity as evidence, never as deployment authority. Inconsistent or newer responses fail closed.
function parseReport(reply: unknown): Report | null {
  if (!reply || typeof reply !== "object" ||
    !("dispatchEnabled" in reply) || reply.dispatchEnabled !== false ||
    !("reason" in reply) || typeof reply.reason !== "string" ||
    !("identity" in reply) || !("ownership" in reply)) return null;
  const { reason, identity, ownership } = reply;
  if (identity !== "unconfirmed" && identity !== "matched_records") return null;
  if (ownership !== null && ownership !== "customer-owned" && ownership !== "zenith-managed") return null;
  if ((reason === "identity_only_not_deployable") !== (identity === "matched_records")) return null;
  if (identity === "matched_records" && ownership === null) return null;
  return { owner: ownership, reason };
}

function AccountMark({ managed }: { managed: boolean }) {
  // Ownership is visual, not interactive: one account boundary vs a managed stack.
  return <svg aria-hidden="true" viewBox="0 0 56 56" fill="none" className="size-14 shrink-0">
    <g stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
      {managed ? <>
        <path d="m8 33 20 10 20-10" className="text-ink-faint" />
        <path d="m8 27 20 10 20-10" className="text-ink-mute" />
        <path d="m8 21 20-10 20 10-20 10z" fill="var(--inset)" className="text-ink" />
        <path d="m23 21 5-2.6 5 2.6-5 2.6z" fill="var(--signal-text)" stroke="none" />
      </> : <>
        <path d="m11 20 17-9 17 9v18l-17 9-17-9z" fill="var(--inset)" className="text-ink-mute" />
        <path d="m11 20 17 9 17-9M28 29v18" className="text-ink" />
        <path d="m19 16 17 9v6" className="text-signal-text" />
      </>}
    </g>
  </svg>;
}

const hosts = [
  { id: "customer-owned", name: "Your AWS account", caption: "You control account access." },
  { id: "zenith-managed", name: "Zenith Managed", caption: "Zenith operates the workload account." },
] as const;

export function AwsOwnershipCheck({ workspaceId, environmentId }: { workspaceId: string; environmentId: string }) {
  const [state, setState] = useState<"idle" | "checking" | "result" | "failed">("idle");
  const [report, setReport] = useState<Report | null>(null);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => { pending.current?.abort(); }, []);

  async function check() {
    if (pending.current) return;
    const ctl = new AbortController(); pending.current = ctl;
    setReport(null); setState("checking");
    try {
      const res = await fetch(`/api/platform/v1/environments/${encodeURIComponent(environmentId)}/aws-target-preflight`, {
        credentials: "same-origin", cache: "no-store", signal: ctl.signal, headers: { "x-zenith-workspace": workspaceId },
      });
      if (!res.ok) throw new Error();
      const checked = parseReport(await res.json());
      if (!checked) throw new Error();
      if (!ctl.signal.aborted) { setReport(checked); setState("result"); }
    } catch {
      if (!ctl.signal.aborted) setState("failed");
    } finally { pending.current = undefined; }
  }

  const [heading, detail] = state === "failed" ? failed : state === "checking" ? ["Checking records", "Reading this environment’s saved ownership."]
    : report ? (Object.hasOwn(copy, report.reason) ? copy[report.reason] : generic) : idle;
  const Icon = state === "failed" ? CircleHelp : report?.reason === "identity_only_not_deployable" ? CircleCheck : CircleDashed;

  return <section className="app-panel overflow-hidden" aria-label="AWS hosting check">
    <header className="flex items-start justify-between gap-4 px-6 pt-6">
      <div>
        <span className="text-[11px] font-semibold tracking-[0.12em] text-ink-faint">AWS</span>
        <h2 className="mt-0.5 text-[24px] leading-tight font-semibold tracking-[-0.035em]">Hosting ownership</h2>
      </div>
      <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2.5 py-1 text-xs text-ink-mute">
        <Eye size={13} aria-hidden="true" /> Read only
      </span>
    </header>
    <ul aria-label="AWS hosting modes" className="mx-6 mt-5 grid grid-cols-1 sm:grid-cols-2 overflow-hidden rounded-xl border border-line bg-bg2">
      {hosts.map((mode) => <li key={mode.id} className={`relative flex min-w-0 items-center gap-4 px-4 py-3.5
        border-line first:border-b sm:first:border-b-0 sm:first:border-r ${report?.owner === mode.id ? "bg-inset" : ""}`}>
        <AccountMark managed={mode.id === "zenith-managed"} />
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <strong className="text-[15px] font-semibold tracking-tight">{mode.name}</strong>
            {report?.owner === mode.id && <span className="text-xs font-medium text-signal-text">Saved mode</span>}
          </div>
          <p className="mt-0.5 text-xs text-ink-mute">{mode.caption}</p>
        </div>
      </li>)}
    </ul>
    <footer className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
      <div className="flex min-w-0 items-start gap-2.5" role="status" aria-live="polite" aria-atomic="true">
        <Icon size={17} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-mute" />
        <div>
          <p className="text-sm font-semibold">{heading}</p>
          <p className="mt-0.5 text-xs text-ink-mute">{detail}</p>
        </div>
      </div>
      <Button size="sm" variant="quiet" busy={state === "checking"} icon={<ScanLine size={15} aria-hidden="true" />} onClick={check}>
        {state === "idle" ? "Check ownership" : state === "checking" ? "Checking records" : "Check again"}
      </Button>
    </footer>
  </section>;
}
