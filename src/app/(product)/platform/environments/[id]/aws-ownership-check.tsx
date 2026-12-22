"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

const messages: Readonly<Record<string, string>> = {
  choose_aws_ownership: "Choose who hosts this environment: your AWS account or Zenith Managed.",
  managed_aws_runtime_not_bound: "This environment points to Zenith’s managed runtime, not a confirmed AWS workload account.",
  explicit_aws_region_required: "Select AWS and an explicit region for this environment.",
  verified_aws_connection_required: "A healthy, verified AWS connection for this region is required. Review it in Connections.",
  ownership_evidence_unavailable: "Zenith can’t read independent AWS ownership records for this environment yet.",
  current_ownership_evidence_required: "There is no current ownership review for this environment and connection.",
  ambiguous_ownership_evidence: "More than one current ownership record applies. An operator must reconcile them.",
  identity_only_not_deployable: "The saved review and current connection agree. This does not verify IAM permissions, the runtime, or a deployment.",
  invalid_policy: "The operator’s AWS ownership policy is missing or invalid.",
  invalid_scope: "The ownership review does not identify this workspace, project, and environment.",
  invalid_reviewed_target: "No complete AWS target was recorded in the approved review.",
  scope_mismatch: "The saved ownership records belong to different environment scopes.",
  binding_mismatch: "The AWS binding has changed since it was reviewed.",
  managed_target_not_enabled: "This is not the enabled Zenith Managed workload target.",
  environment_binding_mismatch: "The saved target does not match the current environment and AWS connection.",
  binding_unavailable: "The reviewed target has no active binding. Recheck the connection before reviewing again.",
  region_not_enabled: "This region is not enabled by the private beta policy.",
  account_not_allowed: "The recorded account is not allowed for this hosting mode.",
};
export function AwsOwnershipCheck({ workspaceId, environmentId }: { workspaceId: string; environmentId: string }) {
  const [message, setMessage] = useState("Compare the selected hosting mode with the recorded AWS connection. This check does not contact AWS.");
  const [busy, setBusy] = useState(false);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => { pending.current?.abort(); }, []);
  async function check() {
    if (pending.current) return;
    const ctl = new AbortController(); pending.current = ctl;
    setBusy(true);
    try {
      const res = await fetch(`/api/platform/v1/environments/${encodeURIComponent(environmentId)}/aws-target-preflight`, {
        credentials: "same-origin", cache: "no-store", signal: ctl.signal, headers: { "x-zenith-workspace": workspaceId },
      });
      if (!res.ok) throw new Error();
      const report: unknown = await res.json();
      if (!report || typeof report !== "object" || !("dispatchEnabled" in report) || report.dispatchEnabled !== false ||
        !("reason" in report) || typeof report.reason !== "string") throw new Error();
      if (!ctl.signal.aborted) setMessage(Object.hasOwn(messages, report.reason) ? messages[report.reason]
        : "The saved AWS target no longer matches this environment. Review the ownership and connection settings.");
    } catch {
      if (!ctl.signal.aborted) setMessage("The check couldn’t be completed. Refresh your workspace session and try again.");
    } finally {
      pending.current = undefined;
      if (!ctl.signal.aborted) setBusy(false);
    }
  }
  return <section className="app-panel p-5" aria-label="AWS hosting check">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-base font-medium">AWS hosting check</h2>
      <span className="rounded-full border border-stroke px-2 py-0.5 text-xs text-ink-mute">Read only</span>
    </div>
    <p className="my-3 text-sm text-ink-mute" role="status" aria-live="polite">{message}</p>
    <Button size="sm" variant="quiet" disabled={busy} onClick={check}>{busy ? "Checking…" : "Check ownership"}</Button>
  </section>;
}
