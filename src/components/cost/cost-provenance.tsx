/**
 * Labels that travel with every environment dollar figure:
 * - `SimulatedChip`: "Simulated: not billed" for Sandbox and LocalStack.
 * - `CostBasisChips`: the simulated chip plus "Estimate" or the labelled
 *   "Flat-rate fallback".
 * - `CostProvenance`: where the figure comes from (provider/region, catalog
 *   version and price date, or the flat-rate fallback and why).
 * Shared by the deploy review, the cost card, placement and the running-cost
 * view so the wording never drifts.
 *
 * Client-safe: nothing here imports the price catalog. Figures arrive already
 * priced (the project payload's `changeset.cost`, or a server component).
 */
import { Chip } from "@/components/ui/chip";
import { cx } from "@/lib/format";
import type { ChangesetCost } from "@/lib/domain/types";

export const SIMULATED_LABEL = "Simulated: not billed";
export const FLAT_FALLBACK_LABEL = "Flat-rate fallback";
/** The one sentence every running-cost surface carries. */
export const NO_BILLING_DISCLAIMER = "Zenith has no billing integration; this is a list-price estimate, not your bill.";

/** Providers whose deploys bill nothing. Mirrors `@/lib/cost/estimate`, which is not client-safe. */
export const SIMULATED_PROVIDERS: readonly string[] = ["sandbox", "localstack"];
export const isSimulatedProvider = (provider: string | undefined): boolean => !!provider && SIMULATED_PROVIDERS.includes(provider);

const PROVIDER_NAMES: Record<string, string> = {
  aws: "AWS", gcp: "Google Cloud", azure: "Azure", oci: "Oracle Cloud", zenith: "Zenith-hosted",
  sandbox: "Sandbox", localstack: "LocalStack", kubernetes: "Kubernetes",
};
export const costProviderName = (p: string): string => PROVIDER_NAMES[p] ?? p;

type Provenance = Pick<ChangesetCost, "basis" | "simulated" | "label"> & Partial<Pick<ChangesetCost, "provider" | "region" | "catalogVersion" | "priceDate">>;

export function SimulatedChip({ className }: { className?: string }) {
  return (
    <Chip tone="info" className={className} title="Sandbox and LocalStack run nothing billable. The figure is what the same system would cost on the priced cloud.">
      {SIMULATED_LABEL}
    </Chip>
  );
}

/** Small "Estimate" / "Flat-rate fallback" chip plus the simulated chip when relevant. */
export function CostBasisChips({ cost, simulated, className }: { cost?: Pick<ChangesetCost, "basis" | "simulated" | "label"> | null; simulated?: boolean; className?: string }) {
  const sim = cost?.simulated ?? simulated ?? false;
  return (
    <span className={cx("inline-flex flex-wrap items-center gap-1", className)}>
      {sim ? <SimulatedChip /> : null}
      {!cost ? (
        <Chip>Estimate</Chip>
      ) : (
        <Chip tone={cost.basis === "flat_fallback" ? "warn" : "neutral"} title={cost.label}>
          {cost.basis === "flat_fallback" ? FLAT_FALLBACK_LABEL : "Estimate"}
        </Chip>
      )}
    </span>
  );
}

/** "AWS us-east-1 · catalog 2026-10 · prices as of 2026-10-01", or the fallback in words. */
export function costSourceText(cost: Provenance): string {
  if (cost.basis === "flat_fallback") return `${FLAT_FALLBACK_LABEL}: ${cost.label}`;
  const where = [cost.provider ? costProviderName(cost.provider) : undefined, cost.region].filter(Boolean).join(" ");
  return [
    where ? `${where} list prices` : "List prices",
    cost.catalogVersion ? `catalog ${cost.catalogVersion}` : undefined,
    cost.priceDate ? `prices as of ${cost.priceDate}` : undefined,
  ].filter(Boolean).join(" · ");
}

/** The label's detail after its first sentence (approximations, flat-priced items, the simulated note). */
function labelDetail(label: string): string | undefined {
  const parts = label.split(/(?<=\)\.)\s+/);
  const rest = parts.slice(1).join(" ").trim();
  return rest || undefined;
}

/**
 * Provenance under a figure: the compact source line, and the rest of the
 * pricing label when it says more (the simulated equivalent, an approximated
 * region, items priced from the flat table).
 */
export function CostProvenance({ cost, className }: { cost?: Provenance | null; className?: string }) {
  if (!cost) return null;
  const extra = cost.basis === "catalog" ? labelDetail(cost.label) : undefined;
  return (
    <div className={cx("space-y-0.5 text-[12px] text-ink-faint", className)} data-testid="cost-provenance">
      <p title={cost.label}>{costSourceText(cost)}</p>
      {extra ? <p>{extra}</p> : null}
    </div>
  );
}
