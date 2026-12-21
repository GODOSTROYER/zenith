"use client";
/**
 * Estimated running cost: what the revision DEPLOYED to this environment
 * costs per month at list price, per resource, plus shared networking and the
 * total. Priced on the server for the environment's provider and region (the
 * project payload's `changeset.cost`); this file only lays the figures out.
 *
 * Zenith has no billing integration. Every figure here is a list-price
 * estimate and says so; Sandbox and LocalStack figures are what the same
 * system would cost on the priced cloud, and carry the simulated chip.
 */
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { CostBasisChips, CostProvenance, NO_BILLING_DISCLAIMER } from "@/components/cost/cost-provenance";
import type { RunningCostBreakdown } from "@/components/cost/running-cost-model";
import { fmtUsd } from "@/lib/format";

export interface RunningCostProps {
  environmentName: string;
  /** false when nothing has been deployed to this environment yet */
  deployed: boolean;
  revisionNumber?: number;
  breakdown: RunningCostBreakdown | undefined;
  loading: boolean;
  /** true when the deployed revision is known but could not be read */
  unavailable?: boolean;
  simulated?: boolean;
}

export function RunningCost({ environmentName, deployed, revisionNumber, breakdown, loading, unavailable, simulated }: RunningCostProps) {
  return (
    <Card
      title={<span id="running-cost">Estimated running cost</span>}
      subtitle={revisionNumber !== undefined ? `What r${revisionNumber}, deployed to ${environmentName}, costs per month at list price.` : `What ${environmentName} runs, per month at list price.`}
      actions={<CostBasisChips cost={breakdown?.cost} simulated={simulated} />}
    >
      {!deployed ? (
        <p className="text-[13px] text-ink-mute">Nothing is deployed to {environmentName} yet, so nothing is running to estimate. The deploy review shows what the first deploy would cost.</p>
      ) : !breakdown ? (
        loading ? (
          <Skeleton height={120} />
        ) : (
          <p className="text-[13px] text-ink-mute">
            {unavailable ? "The deployed revision could not be read, so its running cost cannot be estimated. Retry it above." : "This environment's pricing is not available yet."}
          </p>
        )
      ) : (
        <div className="space-y-3">
          <table className="w-full text-[13px]" aria-label={`Estimated monthly running cost of ${environmentName}`}>
            <thead>
              <tr className="border-b border-line text-left text-[11px] tracking-[0.04em] text-ink-faint uppercase">
                <th scope="col" className="py-1.5 pr-3 font-medium">Resource</th>
                <th scope="col" className="py-1.5 text-right font-medium">Per month</th>
              </tr>
            </thead>
            <tbody>
              {breakdown.rows.map((r) => (
                <tr key={r.id} className="border-b border-line" data-testid="running-cost-row">
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                    <span className="break-all font-mono text-ink">{r.name}</span> <span className="text-[12px] text-ink-faint">{r.kind}</span>
                  </th>
                  <td className="tnum py-1.5 text-right font-mono text-ink" data-usd={r.usd}>{fmtUsd(r.usd)}</td>
                </tr>
              ))}
              {breakdown.sharedUsd > 0 && (
                <tr className="border-b border-line" data-testid="running-cost-row">
                  <th scope="row" className="py-1.5 pr-3 text-left font-normal">
                    <span className="text-ink">Shared networking</span> <span className="text-[12px] text-ink-faint">load balancer, NAT gateway, public IPs, egress</span>
                  </th>
                  <td className="tnum py-1.5 text-right font-mono text-ink" data-usd={breakdown.sharedUsd}>{fmtUsd(breakdown.sharedUsd)}</td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row" className="pt-2 pr-3 text-left font-medium text-ink">Total, estimated</th>
                <td className="tnum pt-2 text-right font-mono text-[15px] font-medium text-ink" data-testid="running-cost-total">{fmtUsd(breakdown.totalUsd)}</td>
              </tr>
            </tfoot>
          </table>
          {breakdown.freeCount > 0 && (
            <p className="text-[12px] text-ink-faint">{breakdown.freeCount} item{breakdown.freeCount === 1 ? " has" : "s have"} no list price of {breakdown.freeCount === 1 ? "its" : "their"} own (routes and bindings are covered by shared networking).</p>
          )}
          {Math.abs(breakdown.sumUsd - breakdown.totalUsd) >= 0.01 && (
            <p className="text-[12px] text-ink-faint">Rows are rounded to the cent{breakdown.exact ? "" : " and recovered from the pending changes"}; the total is the estimate for the whole revision.</p>
          )}
          <CostProvenance cost={breakdown.cost} />
        </div>
      )}
      <p className="mt-3 border-t border-line pt-3 text-[12px] text-ink-mute">{NO_BILLING_DISCLAIMER}</p>
    </Card>
  );
}
