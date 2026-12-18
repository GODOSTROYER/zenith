"use client";
import { GitBranch } from "lucide-react";
import { useMemo } from "react";
import { DetailCard } from "@/components/flow/detail-card";
import { useProjectData } from "@/components/shell/project-context";
import { useShell } from "@/components/shell/shell-context";
import { TimeAgo } from "@/components/ui/time-ago";
import { KeyValueList, KeyValueRow } from "@/components/ui/key-value";
import { useRevisionEstimate } from "@/lib/client/planning-estimates";
import { useJson } from "@/lib/client/api";
import type { AuditEvent, Deployment, Environment, Revision } from "@/lib/domain/types";
import { money } from "@/lib/view/cost";
import { revisionImages } from "@/lib/view/observed-operations";
import { findDeploymentApproval, matchingRevision, releaseGitSources } from "@/lib/view/deploys-inspect";
import { runDurationMs, shortDuration } from "@/lib/view/deploys-run";
import type { ReleaseFacts } from "@/components/deploy/run/use-release-facts";
import { RollbackBaselineCard } from "./rollback-baseline";

interface SnapshotPrice {
  totalUsd: number;
  perNode: Record<string, number>;
  label: string;
  simulated?: boolean;
}

function useSnapshotPrices(environment: Environment | undefined, target?: Revision, prior?: Revision) {
  const { changesets } = useProjectData();
  const serverPlanned = useRevisionEstimate(environment?.id, target?.id);
  const serverBefore = useRevisionEstimate(environment?.id, prior?.id);
  const prices = environment ? changesets[environment.id]?.cost : undefined;
  return useMemo(() => {
    const price = (r?: Revision, quote?: SnapshotPrice): SnapshotPrice | undefined => {
      if (quote) return quote;
      if (!r) return undefined;
      if (prices && r.id === environment?.deployedRevisionId) {
        return {
          totalUsd: prices.currentMonthlyUsd,
          perNode: prices.deployedPerNodeMonthlyUsd ?? {},
          label: prices.label,
          simulated: prices.simulated,
        };
      }
      return undefined;
    };
    return { planned: price(target, serverPlanned.data), before: price(prior, serverBefore.data) };
  }, [prices, environment?.deployedRevisionId, target, prior, serverPlanned.data, serverBefore.data]);
}

const revisionApi = (id?: string) => id ? `/api/revisions/${encodeURIComponent(id)}` : null;

export function useRecordedRelease(projectId: string, revisionId: string | undefined) {
  const read = useJson<{ revision: Revision }>(revisionApi(revisionId));
  return { snapshot: matchingRevision(read.data?.revision, projectId, revisionId), loading: read.loading || (Boolean(revisionId) && !read.data && !read.error) };
}

export function useReleaseDetails(deployment: Deployment, environment?: Environment) {
  const { snapshot: targetSnapshot, loading: snapshotsLoading } = useRecordedRelease(deployment.projectId, deployment.revisionId);
  const { snapshot: previousSnapshot } = useRecordedRelease(deployment.projectId, deployment.previousRevisionId);
  const estimates = useSnapshotPrices(environment, targetSnapshot, previousSnapshot);
  const query = new URLSearchParams({ env: deployment.environmentId, action: "deploy.approve", result: "ok", limit: "50" });
  if (Number.isFinite(Date.parse(deployment.createdAt))) query.set("from", deployment.createdAt);
  if (deployment.endedAt && Number.isFinite(Date.parse(deployment.endedAt))) query.set("to", deployment.endedAt);
  const audit = useJson<{ events: AuditEvent[] }>(`/api/projects/${encodeURIComponent(deployment.projectId)}/audit?${query}`);
  const approved = findDeploymentApproval(audit.data?.events ?? [], deployment);
  return {
    targetSnapshot,
    previousSnapshot,
    estimates,
    snapshotsLoading,
    snapshotsUnavailable: !snapshotsLoading && !targetSnapshot,
    approval: approved ? { label: approved.actor.name || "Not recorded", at: approved.ts } : { label: audit.loading ? "Checking audit trail…" : audit.error ? "Audit trail unavailable" : "Not in loaded audit records" },
  };
}

type ReleaseDetailsProps = {
  deployment: Deployment;
  facts: ReleaseFacts;
  snapshot?: Revision;
  before?: SnapshotPrice;
  planned?: SnapshotPrice;
  approval: { label: string; at?: string };
};

const price = (value: number | undefined, unknown: string) =>
  value !== undefined && Number.isFinite(value) ? money(value, { perMonth: true }) : unknown;

export function RecordedSource({ snapshot, loading }: { snapshot?: Revision; loading?: boolean }) {
  const sources = useMemo(() => releaseGitSources(snapshot?.manifest), [snapshot]);
  const images = useMemo(() => revisionImages(snapshot), [snapshot]);
  return sources.length || images.length ? (
    <ul aria-label="Source recorded in the revision" className="mb-3 space-y-2">
      {sources.map(s => <li key={s.repository + ":" + s.configuredRef} className="min-w-0 rounded-ctl bg-inset px-3 py-2.5 text-[13px]">
        <p className="break-words font-semibold text-ink">{s.repository}</p>
        <p className="mt-0.5 break-all font-mono text-[12px] text-ink-mute" title={s.commit}>
          {s.commit ? `Configured commit ${s.commit.slice(0, 10)}` : `Configured ref ${s.configuredRef}`}
        </p>
      </li>)}
      {images.map(image => <li key={image} className="break-all rounded-ctl bg-inset px-3 py-2.5 text-[13px]"><span className="font-semibold">Configured image:</span> {image}</li>)}
    </ul>
  ) : <p className="mb-3 rounded-ctl bg-inset px-3 py-2.5 text-[13px] text-ink-mute">{loading ? "Reading the revision…" : !snapshot ? "Source revision unavailable." : "No Git or image source recorded for this revision."}</p>;
}

export function ReleaseDetailsCard({ deployment, facts, snapshot, before, planned, approval }: ReleaseDetailsProps) {
  const { boot } = useShell();
  const provider = boot?.connections.find(conn => conn.id === facts.environment?.connectionId)?.provider;
  const showBaseline = deployment.status === "succeeded" && deployment.executor === "workflow" && provider === "aws" && facts.isLiveNow;
  const trigger = facts.rollback ? "Rollback" : { user: "User request", navigator: "Gimbal", system: "System" }[deployment.actor.type];
  const live = facts.liveNumber !== null
    ? `Revision ${facts.liveNumber}`
    : facts.environment?.deployedRevisionId ? "Revision number unavailable" : "Nothing deployed";
  const sourcePriceLabels = [...new Set([before?.label, planned?.label].filter(Boolean))];
  const sim = before?.simulated || planned?.simulated || facts.costSimulated;
  return (
    <DetailCard
      title="Release details"
      icon={<GitBranch aria-hidden="true" size={18} className="text-ink-mute" />}
      divided={false}
      footer={
        <div className="space-y-2 text-[12.5px] leading-5 text-ink-mute">
          <p>These estimates price revision snapshots at today’s available list-price basis, not historical charges. Retained resources can cost extra.</p>
          {sourcePriceLabels.map(label => label && <p key={label}>{label}</p>)}
          {sim && <p>Simulated estimates are not billed.</p>}
        </div>
      }
    >
      <RecordedSource snapshot={snapshot} />
      <KeyValueList aria-label="Release metadata">
        <KeyValueRow label="Trigger" value={trigger || "Not recorded"} />
        <KeyValueRow label="Started by" value={deployment.actor.name || "Not recorded"} />
        <KeyValueRow label="Approved by" value={<span className="whitespace-normal text-right">{approval.label}{approval.at && <> · <TimeAgo iso={approval.at} /></>}</span>} />
        <KeyValueRow label="Duration" value={shortDuration(runDurationMs(deployment)) || "Not recorded"} mono />
        <KeyValueRow label="Current revision" value={<span className="whitespace-normal text-right">{live}</span>} />
      </KeyValueList>
      {showBaseline && <RollbackBaselineCard deployment={deployment} show />}
      <KeyValueList aria-label="Cost estimates" className="mt-3 border-t border-line pt-2">
        <KeyValueRow label="Current estimate" value={price(facts.monthlyUsd, "Not available")} mono />
        <KeyValueRow label="Before deployment" value={price(before?.totalUsd, deployment.previousRevisionId ? "Not available" : "No previous revision")} mono />
        <KeyValueRow label="Planned estimate" value={price(planned?.totalUsd, "Not available")} mono />
        {!planned && Number.isFinite(deployment.estCostDeltaUsd) && <KeyValueRow label="Recorded estimate change" value={money(deployment.estCostDeltaUsd, { perMonth: true, sign: true })} mono />}
      </KeyValueList>
    </DetailCard>
  );
}
