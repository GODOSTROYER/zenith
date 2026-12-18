"use client";

import type { Deployment } from "@/lib/domain/types";
import { useJson } from "@/lib/client/api";
import type { RollbackBaseline, RollbackHold } from "@/lib/release-safety/rollback-baseline";

const WHAT_IS_MISSING: Record<RollbackHold, string> = {
  no_previous_revision: "No distinct previous revision is recorded.",
  not_current: "This is not the current deployment of this environment.",
  newer_history: "A newer deployment record exists, so this run cannot establish the current baseline.",
  another_deployment: "Another deployment is in progress.",
  previous_run_unknown: "A previous successful deployment of this revision could not be confirmed.",
  previous_run_ambiguous: "History cannot identify exactly which earlier deployment served this revision.",
  history_unavailable: "The previous release history could not be read.",
  unsupported_manifest: "This release is outside the single web service baseline supported by this check.",
  operation_unverified: "The matching platform deployment has no confirmed successful result.",
  configuration_unverified: "The previous run’s applied configuration could not be matched to its reviewed revision.",
  image_unverified: "The previous run has no verified readback for its pinned image.",
};

type Lookup = {
  deploymentId: string;
  revisionId: string;
  baseline: RollbackBaseline;
};

export function RollbackBaselineCard({ deployment, show }: { deployment: Deployment; show: boolean }) {
  const read = useJson<Lookup>(show ? `/api/deployments/${encodeURIComponent(deployment.id)}/rollback-baseline` : null);
  if (!show) return null;
  const baseline = !read.error && read.data?.deploymentId === deployment.id && read.data.revisionId === deployment.revisionId
    ? read.data.baseline : undefined;
  return <RollbackBaselineContent baseline={baseline} loading={read.loading} />;
}

/** No approval/action, URL, or live-health indicator can be produced by this historical evidence. */
export function RollbackBaselineContent({ baseline, loading }: { baseline?: RollbackBaseline; loading: boolean }) {
  const note = baseline?.state === "held" ? WHAT_IS_MISSING[baseline.reason] : "Rollback evidence is unavailable.";
  return (
    <section aria-label="Rollback evidence" className="mt-4 border-t border-line pt-3 text-[13px] leading-5">
      <h3 className="font-semibold text-ink">Previous release evidence</h3>
      {baseline?.state === "recorded" ? <>
        <p className="mt-1 text-ink-mute">Revision {baseline.revisionNumber}: the applied plan and serving image readback matched their recorded identities.</p>
        <dl className="mt-2 space-y-1">
          <div><dt className="inline text-ink-mute">Image digest: </dt><dd className="inline break-all font-mono text-[12px]">{baseline.imageDigest}</dd></div>
          <div><dt className="inline text-ink-mute">Applied plan configuration digest: </dt><dd className="inline break-all font-mono text-[12px]">{baseline.appliedPlanConfigurationDigest}</dd></div>
        </dl>
      </> : <p role="status" className="mt-1 text-ink-mute">{loading ? "Reading the previous release records…" : note}</p>}
      <p className="mt-2 text-ink-mute">This does not authorize rollback or verify the public site. Runtime settings, data and secret versions are separate checks.</p>
    </section>
  );
}
