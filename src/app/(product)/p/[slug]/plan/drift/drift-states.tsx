"use client";
/**
 * The non-populated states both drift pages share (47 state 1 and the restore
 * confirm): loading, never deployed, provider cannot read back, request failed.
 */
import Link from "next/link";
import { Activity, RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import type { DriftState } from "@/lib/view/plan-release-drift";

export function DriftLoading() {
  return (
    <div aria-busy="true" aria-label="Checking for drift" className="flex flex-col gap-4">
      <Skeleton height={28} width="40%" />
      <Skeleton height={180} />
    </div>
  );
}

export interface DriftStateNoticeProps {
  state: Exclude<DriftState, { kind: "clear" } | { kind: "drift" }>;
  envName: string;
  /** where "Review release draft" goes for a never-deployed environment */
  draftHref: string;
  onRetry: () => void;
  retrying: boolean;
}

/** Everything except a successful read. Returns the right explanation for each refusal. */
export function DriftStateNotice({ state, envName, draftHref, onRetry, retrying }: DriftStateNoticeProps) {
  switch (state.kind) {
    case "loading":
      return <DriftLoading />;
    case "not-deployed":
      return (
        <div className="rounded-card border border-line bg-bg2">
          <EmptyState
            icon={<Activity className="h-5 w-5" />}
            title={`${envName} hasn't been deployed yet`}
            body="Drift compares what is running with the revision Zenith deployed. Nothing runs here yet, so there is nothing to compare."
            action={
              <Link href={draftHref} className="text-[14px] font-semibold text-signal-text hover:underline">
                Review the release draft
              </Link>
            }
          />
        </div>
      );
    case "unsupported":
      return (
        <Callout tone="info" title="This provider can't check for drift">
          <p>{state.message}</p>
          {state.fix && <p className="mt-1">{state.fix}</p>}
        </Callout>
      );
    case "error":
      return (
        <Callout
          tone="err"
          title="Couldn't check for drift"
          actions={
            <Button size="sm" icon={<RotateCw aria-hidden="true" className="h-3.5 w-3.5" />} busy={retrying} onClick={onRetry}>
              Try again
            </Button>
          }
        >
          <p>{state.message}</p>
          {state.fix && <p className="mt-1">{state.fix}</p>}
        </Callout>
      );
  }
}
