import { ArrowRight, Ban } from "lucide-react";

export type TargetComparisonIdentity = { label: string; region?: string };
type Props = {
  current?: TargetComparisonIdentity;
  proposed?: TargetComparisonIdentity;
  state: "none" | "eligible" | "unavailable";
};

/** Saved plus proposed assignment for a future deploy. Neither is evidence of what is serving. */
export function EnvironmentTargetComparison({ current, proposed, state }: Props) {
  const hasProposal = state !== "none";
  return <dl aria-label="Deployment target comparison" className="grid max-w-[46rem] gap-3 border-y border-line py-3 sm:grid-cols-2 sm:gap-8">
    <div className="min-w-0">
      <dt className="text-xs font-medium text-ink-mute">Current target</dt>
      <dd className="mt-1 break-words text-sm font-medium leading-snug text-ink">{current?.label || "Not confirmed"}
        {current?.region && <span className="mt-0.5 block break-all font-mono text-xs font-normal text-ink-mute">{current.region}</span>}
      </dd>
    </div>
    <div className="relative min-w-0">
      <ArrowRight aria-hidden="true" size={14} strokeWidth={1.6} className="absolute -left-6 top-5 hidden text-ink-mute sm:block" />
      <dt className="text-xs font-medium text-ink-mute">Proposed target</dt>
      <dd className={"mt-1 break-words text-sm font-medium leading-snug " + (state === "unavailable" ? "text-warn" : hasProposal ? "text-ink" : "text-ink-mute")}>
        {state === "unavailable" && <Ban aria-hidden="true" size={14} strokeWidth={1.7} className="mr-1.5 inline align-[-0.12em]" />}
        {hasProposal ? proposed?.label || (state === "unavailable" ? "Unavailable target" : "Not confirmed") : "Not selected"}
        {state === "unavailable" && proposed?.label && <span className="sr-only"> · unavailable</span>}
        {hasProposal && proposed?.region && <span className="mt-0.5 block break-all font-mono text-xs font-normal text-ink-mute">{proposed.region}</span>}
      </dd>
    </div>
  </dl>;
}
