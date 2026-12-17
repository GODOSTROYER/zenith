"use client";
/**
 * "Proposed change" — the bottom-centre canvas card (14) while the selected
 * environment has pending changes. One change → its title; several → "N
 * proposed changes". The figure is always the changeset's server-priced total
 * (`estimateDelta(changeset).deltaUsd`, the same "Change" line Review changes
 * shows), labelled `est.` (D2). Click → `?panel=review`.
 *
 * Changes are counted as Review changes lists them (`groupChangeItems`: a
 * binding created with its endpoint folds into that endpoint's row), with the
 * shared-networking line left out exactly as `pendingChangeCount` leaves it
 * out. Visibility follows `pendingChangeCount`, so the chip shows whenever the
 * toolbar says something is pending.
 */
import { useMemo } from "react";
import Link from "next/link";
import { Layers } from "lucide-react";
import { useProjectData } from "@/components/shell/project-context";
import { usePanelRoute } from "@/components/canvas/use-panel-route";
import { pendingChangeCount, SHARED_ITEM_ID } from "@/components/cost/running-cost-model";
import { IconTile } from "@/components/ui/icon-tile";
import { estimateDelta, groupChangeItems, money, type ManifestGraph } from "@/lib/view";
import type { Changeset } from "@/lib/domain/types";
import { v1View } from "@/lib/resources/upgrade";
import { cx } from "@/lib/format";

export interface ChangeChipSummary {
  /** "Add object storage" or "3 proposed changes" */
  title: string;
  /** rows as Review changes lists them */
  count: number;
  /** server-priced total monthly delta (USD) */
  deltaUsd: number;
  /** "+$6/mo est." */
  deltaLabel: string;
}

/** What the chip says for a changeset, or null when nothing is pending. */
export function changeChipSummary(
  changeset: Pick<Changeset, "items" | "projectedMonthlyUsd" | "totalCostDeltaUsd" | "cost"> | undefined,
  working?: ManifestGraph
): ChangeChipSummary | null {
  if (!changeset || pendingChangeCount(changeset) === 0) return null;
  const items = changeset.items.filter((i) => i.nodeId !== SHARED_ITEM_ID);
  const groups = groupChangeItems(items, working ? { working } : {});
  const count = Math.max(groups.length, 1);
  const deltaUsd = estimateDelta(changeset).deltaUsd;
  return {
    title: count === 1 && groups[0] ? groups[0].title : `${count} proposed changes`,
    count,
    deltaUsd,
    deltaLabel: `${money(deltaUsd, { perMonth: true, sign: true })} est.`,
  };
}

export interface ProposedChangeChipProps {
  className?: string;
}

export function ProposedChangeChip({ className }: ProposedChangeChipProps) {
  const { project, changesets, selectedEnvId } = useProjectData();
  const { hrefFor } = usePanelRoute();
  const changeset = changesets[selectedEnvId];
  const summary = useMemo(
    () => changeChipSummary(changeset, v1View(project.workingManifest)),
    [changeset, project.workingManifest]
  );
  if (!summary) return null;
  const saving = summary.deltaUsd < -0.005;

  return (
    <Link
      href={hrefFor("review")}
      scroll={false}
      data-tour="proposed-change"
      aria-label={`${summary.count === 1 ? "Proposed change" : "Proposed changes"}: ${summary.title}, ${summary.deltaLabel}. Review changes`}
      className={cx(
        "flex w-full max-w-[508px] items-center gap-4 rounded-card border border-line bg-bg2 py-3.5 pl-4 pr-5 shadow-overlay outline-none",
        "transition-colors duration-[var(--dur-fast)] [transition-timing-function:var(--ease-swift)]",
        "hover:border-line-strong focus-visible:ring-2 focus-visible:ring-focus",
        className
      )}
    >
      <IconTile tone="signal" size={40}>
        <Layers aria-hidden="true" />
      </IconTile>
      <span className="min-w-0 flex-1">
        <span className="block text-[12.5px] text-ink-mute">
          {summary.count === 1 ? "Proposed change" : "Proposed changes"}
        </span>
        <span className="block truncate text-[15px] font-medium text-ink">{summary.title}</span>
      </span>
      <span
        className={cx(
          "shrink-0 font-mono text-[13px] tnum font-medium",
          saving ? "text-ok" : Math.abs(summary.deltaUsd) < 0.005 ? "text-ink-faint" : "text-signal-text"
        )}
      >
        {summary.deltaLabel}
      </span>
    </Link>
  );
}
