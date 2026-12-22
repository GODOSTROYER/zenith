import { ArrowDownRight } from "lucide-react";

type AccountIdentity = { label: string; region?: string };

/** Render only the narrow account identity from the server-reviewed target change. */
export function ReviewedTargetComparison({ current, proposed }: { current?: AccountIdentity; proposed?: AccountIdentity }) {
  function identity(account?: AccountIdentity) {
    return <>
      <span className="break-words font-medium text-ink">{account?.label || "Not confirmed"}</span>
      {account?.region && <span className="mt-0.5 block break-all font-mono text-xs text-ink-mute">{account.region}</span>}
    </>;
  }
  return <div>
    <dl aria-label="Reviewed deployment target change" className="divide-y divide-line rounded-lg border border-line px-4 text-[13px]">
      <div className="grid grid-cols-[minmax(0,.85fr)_minmax(0,1fr)] items-baseline gap-x-3 py-2.5">
        <dt className="text-ink-mute">Current target</dt><dd className="min-w-0">{identity(current)}</dd>
      </div>
      <div className="grid grid-cols-[minmax(0,.85fr)_minmax(0,1fr)] items-baseline gap-x-3 py-2.5">
        <dt className="text-ink-mute"><ArrowDownRight size={13} strokeWidth={1.65} aria-hidden="true" className="mr-1.5 inline align-[-0.12em]"/>Proposed target</dt>
        <dd className="min-w-0">{identity(proposed)}</dd>
      </div>
    </dl>
    <p className="mt-3 text-[13px] leading-relaxed text-ink-mute">Only future deployments change. Running resources stay where they are.</p>
  </div>;
}
