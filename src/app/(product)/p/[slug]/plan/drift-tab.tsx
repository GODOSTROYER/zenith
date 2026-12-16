"use client";
/**
 * 35b Drift tab — a compact summary of `GET /api/environments/:id/drift`
 * (count, Simulated, when checked) with a link to the full drift check (47).
 * An environment that was never deployed has nothing to compare against, so
 * it is not asked.
 */
import Link from "next/link";
import { ArrowRight, GitCompareArrows } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Callout } from "@/components/ui/callout";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/ui/status-badge";
import { TimeAgo } from "@/components/ui/time-ago";
import { useEnvironmentDrift } from "@/lib/client/plan-release-plan";
import type { Environment } from "@/lib/domain/types";
import { driftSummaryLine } from "@/lib/view/plan-release-plan";
import { TEXT_LINK } from "./plan-ui";

export function DriftTab({ env, driftHref }: { env: Environment; driftHref: string }) {
  const deployed = Boolean(env.deployedRevisionId);
  const drift = useEnvironmentDrift(env.id, deployed);

  if (!deployed)
    return (
      <div className="rounded-card border border-line bg-bg2">
        <EmptyState
          icon={<GitCompareArrows className="h-5 w-5" aria-hidden="true" />}
          title="Nothing to compare yet"
          body={`${env.name[0].toUpperCase()}${env.name.slice(1)} has never been deployed. Drift compares a deployed revision with what is running, so check again after the first deploy.`}
        />
      </div>
    );

  if (drift.error)
    return (
      <Callout
        tone="err"
        title="Couldn't check for drift"
        actions={
          <Button size="sm" onClick={drift.refresh}>
            Try again
          </Button>
        }
      >
        {drift.error.message}
        {drift.error.fix ? ` ${drift.error.fix}` : ""}
      </Callout>
    );

  if (!drift.data)
    return (
      <div className="flex flex-col gap-3" aria-busy="true" aria-label="Checking for drift">
        <Skeleton height={22} width="50%" />
        <Skeleton height={64} />
      </div>
    );

  const d = drift.data;
  const n = d.items.length;
  return (
    <section aria-labelledby="drift-h" className="rounded-card border border-line bg-bg2 p-5 sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="drift-h" className="text-[18px] font-semibold leading-6 text-ink">
          {driftSummaryLine(d)}
        </h2>
        <StatusBadge tone={n ? "warn" : "ok"} variant="pill">
          {n ? "Drifted" : "In sync"}
        </StatusBadge>
        {d.simulated && (
          <Chip tone="neutral" title="The Sandbox shows example drift: nothing real was inspected.">
            Simulated
          </Chip>
        )}
      </div>
      <p className="mt-2 text-[14px] leading-6 text-ink-mute">
        {n
          ? `What runs in ${env.name} differs from revision ${d.revision.number} in ${n} place${n === 1 ? "" : "s"}. Your draft is not part of this check.`
          : `What runs in ${env.name} matches revision ${d.revision.number}. Your draft is not part of this check.`}{" "}
        {d.provider.displayName} · checked <TimeAgo iso={d.observedAt} />
      </p>
      <div className="mt-4">
        <Link href={driftHref} className={TEXT_LINK}>
          Open drift check
          <ArrowRight aria-hidden="true" className="h-3.5 w-3.5" />
        </Link>
      </div>
    </section>
  );
}
