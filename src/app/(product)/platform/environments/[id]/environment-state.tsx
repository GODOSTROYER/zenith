"use client";
/** Resource and drift records are read-only observations, separate from the AWS ownership review. */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ResourceStateTable } from "@/components/platform/resource-state-table";
import { ResourceStateDetail } from "@/components/platform/resource-state-detail";
import { DriftList } from "@/components/platform/drift-list";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import type { ResourcesView, DriftView } from "../../_lib/read-models";
import { useNow } from "@/components/platform/clock";
import { freshness } from "../../_lib/freshness";

export function EnvironmentState({ resources, drift, hasCursor = false }: { resources: ResourcesView; drift: DriftView; hasCursor?: boolean }) {
  const [selection, setSelection] = useState<{env: string; address: string}>();
  const [reloading, startTransition] = useTransition();
  const router = useRouter(), now = useNow();
  const selected = selection?.env === resources.environmentId ? selection.address : undefined;
  const select = (address: string) => setSelection({env: resources.environmentId, address});
  const row = selected ? resources.rows.find(r => r.node.address === selected) : undefined;
  const matchingReport = drift.report?.environmentId === resources.environmentId ? drift.report : undefined;
  const mismatched = Boolean(drift.report && !matchingReport);
  const finding = selected ? matchingReport?.findings.find(f => f.address === selected) : undefined;
  const oldReading = resources.rows.some(r =>
    (r.observation && freshness(r.observation.observedAt ?? "", now) !== "recent") ||
    (r.runtime && freshness(r.runtime.observedAt ?? "", now) !== "recent"));
  const oldReport = matchingReport && freshness(matchingReport.computedAt, now) !== "recent";

  return <section id="resource-records" tabIndex={-1} aria-label="Stored resource records" className="space-y-5">
    {(oldReading || oldReport) && <Callout tone="warn" title="Some stored readings may be stale">
      A timestamp is older than 15 minutes, missing, or cannot be trusted. Reloading rereads Zenith’s records, not the cloud.
    </Callout>}
    <ResourceStateTable title="Resource records" rows={resources.rows} drift={drift.truncated ? undefined : matchingReport} selectedAddress={selected}
      onSelect={select} emptyPage={hasCursor} noDriftReport={!drift.report && !drift.truncated}
      actions={<Button type="button" variant="quiet" disabled={reloading} aria-busy={reloading || undefined} onClick={() => startTransition(() => router.refresh())}>
        {reloading ? "Reloading resource records…" : "Reload resource records"}
      </Button>}/>
    {row && <ResourceStateDetail row={row} finding={finding}/>}
    {!mismatched && (resources.rows.length > 0 || !!matchingReport) && <DriftList
      report={matchingReport} partial={drift.truncated} selectedAddress={selected} onSelect={select}/>}
    {mismatched && <Callout tone="warn" title="Drift comparison unavailable">The saved report doesn’t match this environment. Its findings aren’t shown.</Callout>}
    {selected && !row && <Callout tone="info">The selected resource has no record on this page.</Callout>}
    {drift.truncated && !mismatched && <Callout tone="info" title="Partial drift report">Only part of the recorded findings and unchecked addresses is shown. Omitted resources have no verified result here.</Callout>}
  </section>;
}
