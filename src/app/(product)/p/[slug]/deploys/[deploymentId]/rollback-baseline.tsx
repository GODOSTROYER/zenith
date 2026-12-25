"use client";

import type { ReactNode } from "react";
import type { Deployment } from "@/lib/domain/types";
import { useJson } from "@/lib/client/api";
import { fmtDate } from "@/lib/format";
import type { RollbackBaseline, RollbackGap, RollbackHold } from "@/lib/release-safety/rollback-baseline";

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

/** More exact than the reason when the record says which part is absent. */
const WHAT_WAS_NOT_RECORDED: Record<RollbackGap, string> = {
  runtime_configuration: "Zenith did not record the configuration the previous release ran with. This applies to releases verified before Zenith began recording it.",
  secret_versions: "The exact version of at least one secret the previous release used is not known. Zenith never uses a newer version in its place.",
  hostname_proof: "The previous release was never confirmed to be serving its hostname.",
};

const secretsUsed = (n: number) =>
  n === 0 ? "This release used no secrets" : n === 1 ? "1 secret, at the exact version it used" : `${n} secrets, each at the exact version it used`;

function Fact({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return <div><dt className="text-ink-mute">{label}</dt><dd className={mono ? "break-all font-mono text-[12px] text-ink" : "break-words text-ink"}>{children}</dd></div>;
}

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
  const note = baseline?.state === "held" ? (baseline.missing ? WHAT_WAS_NOT_RECORDED[baseline.missing] : WHAT_IS_MISSING[baseline.reason]) : "Rollback evidence is unavailable.";
  return (
    <section aria-label="Rollback evidence" className="mt-4 border-t border-line pt-3 text-[13px] leading-5">
      <h3 className="font-semibold text-ink">Previous release evidence</h3>
      {baseline?.state === "recorded" ? <>
        <p className="mt-1 text-ink-mute">Revision {baseline.revisionNumber} ran before this one. Zenith confirmed what it was serving when it was released.</p>
        <dl className="mt-3 space-y-2.5">
          <Fact label="Served at">{baseline.provenHosts.length > 0 ? baseline.provenHosts.join(", ") : "No hostname was recorded"}</Fact>
          <Fact label="Confirmed at"><time dateTime={baseline.provenAt}>{fmtDate(baseline.provenAt)}</time></Fact>
          <Fact label="Secrets">{secretsUsed(baseline.pinnedSecretVersions)}</Fact>
          <Fact label="Image digest" mono>{baseline.imageDigest}</Fact>
          <Fact label="Running configuration digest" mono>{baseline.runtimeConfigurationDigest}</Fact>
          <Fact label="Applied plan digest" mono>{baseline.appliedPlanConfigurationDigest}</Fact>
        </dl>
      </> : <p role="status" className="mt-1 text-ink-mute">{loading ? "Reading the previous release records…" : note}</p>}
      <p className="mt-2 text-ink-mute">{baseline?.state === "recorded" ? "This is a record of what ran then. It" : "This"} does not authorize rollback or verify the public site now. Before a rollback, Zenith checks the image, configuration and secrets again. A rollback never restores data.</p>
    </section>
  );
}
