"use client";
/**
 * 08's impact box — "API instances 1 → 3 · Monthly estimate $49 → $65 est. ·
 * Hosting Zenith" — from real records only:
 *
 * - the headline is the diff of the revision this deployment replaced and the
 *   one it deployed (both from `GET /api/revisions/:id`, `impactHeadline`);
 * - the estimate is the change the deployment recorded (`estCostDeltaUsd`), and
 *   for the live release also today's running estimate (`costImpact`);
 * - hosting is the environment's connection.
 *
 * Before/after totals for deployments that are not live are not stored, so
 * those show the recorded change rather than invented totals.
 */
import type { ReactNode } from "react";
import type { Deployment, Revision } from "@/lib/domain/types";
import { useJson } from "@/lib/client/api";
import { cx } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip } from "@/components/ui/tooltip";
import { SimulatedChip } from "@/components/screens/badges";
import { matchingRevision } from "@/lib/view/deploys-inspect";
import { costImpact, impactHeadline, shortUsd, type ImpactHeadline } from "@/lib/view/deploys-history";

export interface ImpactStatsProps {
  deployment: Pick<Deployment, "id" | "revisionId" | "previousRevisionId" | "estCostDeltaUsd">;
  /** this deployment put the environment's running revision there */
  live: boolean;
  /** today's running estimate for the environment (`changesets[env].cost.currentMonthlyUsd`) */
  currentMonthlyUsd?: number;
  /** where the estimate's prices come from (`changesets[env].cost.label`) */
  pricingLabel?: string;
  /** the environment's connection label ("Zenith Sandbox"), undefined until the shell loads */
  hosting?: string;
  /** the environment runs on the Sandbox: nothing is billed */
  simulated?: boolean;
  /** from `useImpactHeadline` — the detail reads it too, to name the service in "View impact on …" */
  head: ImpactHeadlineState;
}

export type ImpactHeadlineState =
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; headline: ImpactHeadline | undefined };

type RevisionBody = { revision: Revision };

/** The revision diff behind the headline: both manifests, then `impactHeadline`. */
export function useImpactHeadline(projectId: string, revisionId: string, previousRevisionId: string | undefined): ImpactHeadlineState {
  const next = useJson<RevisionBody>(`/api/revisions/${encodeURIComponent(revisionId)}`);
  const prev = useJson<RevisionBody>(previousRevisionId ? `/api/revisions/${encodeURIComponent(previousRevisionId)}` : null);
  const error = next?.error ?? prev?.error;
  const nextManifest = matchingRevision(next.data?.revision, projectId, revisionId)?.manifest;
  const prevManifest = matchingRevision(prev.data?.revision, projectId, previousRevisionId)?.manifest;
  if (error || (next.data && !nextManifest && !next.loading) || (prev.data && !prevManifest && !prev.loading)) return { state: "error" };
  if (!nextManifest || (previousRevisionId && !prevManifest)) return { state: "loading" };
  try {
    return { state: "ready", headline: impactHeadline(prevManifest, nextManifest) };
  } catch {
    return { state: "error" };
  }
}

function Cell({ label, children, extra, first }: { label: string; children: ReactNode; extra?: ReactNode; first?: boolean }) {
  return (
    <div
      className={cx(
        "flex min-w-0 items-center justify-between gap-4 px-5 py-4 sm:block sm:px-6 sm:py-5",
        !first && "border-t border-line sm:border-l sm:border-t-0"
      )}
    >
      <dt className="flex items-center gap-2 text-[14px] text-ink-mute sm:text-[13.5px]">
        {label}
        {extra}
      </dt>
      <dd className="min-w-0 text-right text-[15px] font-semibold text-ink tabular-nums sm:mt-3 sm:text-left sm:text-[20px]">{children}</dd>
    </div>
  );
}

export function ImpactStats({ deployment: d, live, currentMonthlyUsd, pricingLabel, hosting, simulated, head }: ImpactStatsProps) {
  const headline = head.state === "ready" ? head.headline : undefined;
  const cost = costImpact(d, { live, currentMonthlyUsd });
  const estimateTip = [
    cost?.kind === "before_after"
      ? "Today's running estimate for this environment; before is that minus the change this deployment recorded."
      : "The change to the monthly estimate this deployment recorded. Totals before and after are not stored with past deployments.",
    pricingLabel,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <dl aria-label="Impact of this deployment" className="grid grid-cols-1 overflow-hidden rounded-card border border-line bg-bg2 sm:grid-cols-3 sm:py-1">
      <Cell first label={headline?.label ?? "What changed"}>
        {head.state === "loading" ? (
          <Skeleton height={22} width="5rem" className="ml-auto sm:ml-0" />
        ) : head.state === "error" ? (
          <span className="text-[14px] font-normal text-ink-mute">Couldn&apos;t read the revisions</span>
        ) : headline ? (
          <span>
            {headline.before} <span aria-label="to">→</span> {headline.after}
          </span>
        ) : (
          <span className="text-[14px] font-normal text-ink-mute">No changes</span>
        )}
      </Cell>
      <Cell label="Monthly estimate">
        <Tooltip label={estimateTip}>
          <span tabIndex={0} className="rounded-ctl">
            {!cost ? (
              "—"
            ) : cost.kind === "before_after" && Math.round(cost.beforeUsd) === Math.round(cost.afterUsd) ? (
              <>{shortUsd(cost.afterUsd)}<span className="sr-only">, no change</span></>
            ) : cost.kind === "before_after" ? (
              <>
                {shortUsd(cost.beforeUsd)} <span aria-label="to">→</span> {shortUsd(cost.afterUsd)}
              </>
            ) : cost.deltaUsd === 0 ? (
              "No change"
            ) : (
              <>
                {cost.deltaUsd > 0 ? "+" : ""}
                {shortUsd(cost.deltaUsd)}/mo
              </>
            )}
            <span className="ml-1.5 text-[12.5px] font-medium text-ink-mute">est.</span>
          </span>
        </Tooltip>
      </Cell>
      <Cell label="Hosting" extra={simulated ? <SimulatedChip title="The Sandbox runs nothing billable; estimates are the AWS equivalent." /> : undefined}>
        {hosting ?? <Skeleton height={22} width="5rem" className="ml-auto sm:ml-0" />}
      </Cell>
    </dl>
  );
}
