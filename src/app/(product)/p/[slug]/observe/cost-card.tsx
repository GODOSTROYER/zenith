"use client";
/**
 * What this environment costs: what is running now, what the working copy
 * would make it, where the money goes, and the budget it is measured against.
 *
 * Every figure is a list-price estimate for this environment's provider and
 * region, priced on the server (the project payload's `changeset.cost`). The
 * flat-rate table appears only as a labelled fallback, and Sandbox and
 * LocalStack figures carry the "Simulated: not billed" chip.
 */
import { useMemo, useState } from "react";
import { api } from "@/lib/client/api";
import { v1View } from "@/lib/resources/upgrade";
import { monthlyCostUsd } from "@/lib/cost/pricing";
import type { AnyManifest, Changeset, Revision } from "@/lib/domain/types";
import { fmtUsd } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Meter } from "@/components/ui/meter";
import { Sparkline } from "@/components/ui/sparkline";
import { Chip } from "@/components/ui/chip";
import { Skeleton } from "@/components/ui/skeleton";
import { CostBasisChips, CostProvenance, FLAT_FALLBACK_LABEL } from "@/components/cost/cost-provenance";
import type { RunningCostBreakdown } from "@/components/cost/running-cost-model";
import type { RevisionMeta } from "@/components/screens/project-data";
import { ErrorNote } from "@/components/screens/shared";
import { useAsync } from "@/components/screens/use-async";

export interface CostCardProps {
  /** the working copy, for names when nothing is deployed yet */
  working: AnyManifest;
  /** this environment's changeset from the project payload (deployed → working, priced for the environment) */
  changeset: Changeset | undefined;
  /** the deployed revision, per resource; `undefined` until it is loaded or when nothing is deployed */
  breakdown: RunningCostBreakdown | undefined;
  running: Revision | undefined;
  revisions: RevisionMeta[];
  budget: number | undefined;
  environmentName: string;
  deployed: boolean;
  runningLoading: boolean;
  runningError?: unknown;
  /** Sandbox or LocalStack, when the payload has not priced the environment yet */
  simulated?: boolean;
}

export function CostCard({
  working,
  changeset,
  breakdown,
  running,
  revisions,
  budget,
  environmentName,
  deployed,
  runningLoading,
  runningError,
  simulated,
}: CostCardProps) {
  const cost = changeset?.cost;
  /** the working copy once deployed here */
  const total = changeset?.projectedMonthlyUsd ?? Number.NaN;
  /** what this environment runs now — the server's figure for the deployed revision */
  const deployedTotal = deployed ? (cost?.currentMonthlyUsd ?? (changeset ? total - changeset.totalCostDeltaUsd : undefined)) : undefined;
  const delta = changeset?.totalCostDeltaUsd ?? 0;

  // "Largest costs" answers "where does the money go now", so it reads the
  // DEPLOYED revision. Before the first deploy there is nothing running and
  // it shows the working copy instead, and says so.
  const top = useMemo(() => {
    if (deployed) return (breakdown?.rows ?? []).slice(0, 5);
    if (!cost) return [];
    const m = v1View(working);
    const names = new Map<string, { name: string; kind: string }>([
      ...m.services.map((n) => [n.id, { name: n.name, kind: `service · ${n.kind}` }] as const),
      ...m.resources.map((n) => [n.id, { name: n.name, kind: `resource · ${n.kind}` }] as const),
      ...m.routes.map((n) => [n.id, { name: n.host, kind: "route" }] as const),
    ]);
    return Object.entries(cost.perNodeMonthlyUsd)
      .filter(([, usd]) => usd >= 0.005)
      .map(([id, usd]) => ({ id, name: names.get(id)?.name ?? id, kind: names.get(id)?.kind ?? "", usd }))
      .sort((a, b) => b.usd - a.usd)
      .slice(0, 5);
  }, [deployed, breakdown, cost, working]);

  const pct = budget && Number.isFinite(total) ? Math.round((total / budget) * 100) : 0;
  const tone = !budget ? "signal" : pct > 100 ? "err" : pct > 80 ? "warn" : "ok";

  return (
    <Card
      title="Cost & budget"
      subtitle={cost ? "List-price estimates for this environment's provider and region." : "Monthly estimates."}
      actions={<CostBasisChips cost={cost} simulated={simulated} />}
    >
      {!changeset ? (
        <Skeleton height={36} width="65%" />
      ) : deployedTotal === undefined ? (
        <>
          <p className="tnum break-all font-mono text-[28px] leading-tight tracking-[-0.04em] text-ink">{fmtUsd(total)}</p>
          <p className="mt-1 text-[12.5px] text-ink-faint">
            est. per month for the working copy — nothing is deployed to {environmentName} yet
          </p>
        </>
      ) : (
        <>
          <p className="tnum break-all font-mono text-[28px] leading-tight tracking-[-0.04em] text-ink">
            {fmtUsd(deployedTotal)}
          </p>
          <p className="mt-1 text-[12.5px] text-ink-faint">
            est. per month running now{running ? ` — r${running.number}` : ""} in {environmentName}
          </p>
          <p className="mt-3 border-l-2 border-signal pl-3 text-[13px] text-ink-mute">
            {Math.abs(delta) < 0.005
              ? "The working copy has the same estimated monthly cost."
              : `The working copy would make it an estimated ${fmtUsd(total)} — ${fmtUsd(delta, { sign: true })}/month once deployed.`}
          </p>
        </>
      )}
      <CostProvenance cost={cost} className="mt-2" />

      <div className="mt-5 space-y-3">
        <h4 className="text-[13px] font-medium text-ink">
          Largest costs · {deployed ? (running ? `deployed r${running.number}` : "deployed revision") : "working copy (not deployed)"}
        </h4>
        {deployed && !breakdown ? (
          runningLoading ? <Skeleton height={36} /> : (
            <p className="text-[13px] text-ink-mute">
              {runningError ? "The deployed revision could not be read. Retry it above to see where the money goes." : "Per-resource costs are not available yet."}
            </p>
          )
        ) : top.length === 0 ? (
          <p className="text-[13px] text-ink-mute">Nothing with a list price yet.</p>
        ) : (
          top.map((n) => (
            <Meter
              key={n.id}
              value={n.usd}
              max={top[0].usd || 1}
              tone="signal"
              label={n.kind ? `${n.name} · ${n.kind}` : n.name}
              hint={`${fmtUsd(n.usd)}/mo est.`}
            />
          ))
        )}
        {deployed && breakdown && breakdown.sharedUsd > 0 && (
          <p className="text-[12px] text-ink-faint">Plus {fmtUsd(breakdown.sharedUsd)}/mo shared networking. <a href="#running-cost" className="underline decoration-line underline-offset-4 hover:text-ink">Full breakdown</a></p>
        )}
      </div>

      <RevisionCostTrend revisions={revisions} />

      <div className="mt-6 border-t border-line pt-4">
        <h4 className="text-[13px] font-medium text-ink">Working-copy budget</h4>
        {budget ? (
          <div className="mt-2">
            {/* The bar saturates at 100% — the percentage and the overage below
                it are what stay true at 150% and at 400%. */}
            <Meter
              value={Number.isFinite(total) ? total : 0}
              max={budget}
              tone={tone}
              label={`${environmentName} budget`}
              hint={`${fmtUsd(total)} of ${fmtUsd(budget)} (${pct}%)`}
            />
            {pct > 80 && (
              <p className={`mt-2 text-[12.5px] ${pct > 100 ? "text-err" : "text-warn"}`}>
                {pct > 100
                  ? `${fmtUsd(total - budget)} over the ${fmtUsd(budget)} budget — ${pct}% of it. Resize a node, or raise the budget in Settings → Environments.`
                  : `${fmtUsd(budget - total)} remains within the ${fmtUsd(budget)} monthly budget. Review the cost delta before deploying.`}
              </p>
            )}
          </div>
        ) : (
          <p className="mt-2 text-[12.5px] text-ink-mute">
            No budget on {environmentName}. Set one in Settings → Environments to get warned
            before a plan gets expensive.
          </p>
        )}
      </div>
    </Card>
  );
}

const TREND_REVISIONS = 8;

/**
 * Estimated cost of the last few revisions, priced now. Each revision's
 * manifest is a separate request, so it is fetched when asked for rather than
 * on every visit to this page.
 */
function RevisionCostTrend({ revisions }: { revisions: RevisionMeta[] }) {
  const recent = useMemo(
    () => [...revisions].sort((a, b) => a.number - b.number).slice(-TREND_REVISIONS),
    [revisions]
  );
  const [series, setSeries] = useState<{ number: number; usd: number }[]>();
  const { busy, error, run } = useAsync<void>();

  const load = () =>
    run(async () => {
      const loaded = await Promise.all(
        recent.map((r) => api<{ revision: Revision }>(`/api/revisions/${r.id}`))
      );
      setSeries(
        loaded.map((l) => ({
          number: l.revision.number,
          usd: monthlyCostUsd(v1View(l.revision.manifest)),
        }))
      );
    });

  if (recent.length < 2) return null;

  return (
    <div className="mt-6 border-t border-line pt-4">
      <div className="flex items-center justify-between gap-3">
        <h4 className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
          Across revisions
          <Chip tone="warn" title="Revisions are priced in the browser with Zenith's flat-rate table, which is not provider-specific.">{FLAT_FALLBACK_LABEL}</Chip>
        </h4>
        {!series && (
          <Button size="sm" variant="quiet" busy={busy} onClick={load}>
            Price the last {recent.length}
          </Button>
        )}
      </div>
      {error ? <ErrorNote error={error} className="mt-2" /> : null}
      {series && (
        <div className="mt-2 space-y-2">
          <div className="flex items-center gap-3">
            <Sparkline
              points={series.map((s) => s.usd)}
              width={140}
              label={`Estimated monthly cost, r${series[0].number} to r${series[series.length - 1].number}`}
            />
            <span className="tnum text-[12.5px] text-ink">
              {fmtUsd(series[0].usd)} → {fmtUsd(series[series.length - 1].usd)}
            </span>
          </div>
          <p className="text-[11.5px] leading-relaxed text-ink-faint">
            r{series[0].number}–r{series[series.length - 1].number}, each priced with Zenith&apos;s
            flat-rate table (not provider list prices, and well below them). Read it for the
            direction of change, not the amount; nothing here is what was billed.
          </p>
        </div>
      )}
    </div>
  );
}
