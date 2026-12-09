/**
 * Labels that travel with every environment dollar figure:
 * - `SimulatedChip`: "Simulated: not billed" for Sandbox and LocalStack.
 * - `CostProvenance`: where the figure comes from (catalog + price date, or
 *   the labelled flat-rate fallback).
 * Shared by the deploy review, the cost card, placement and the running-cost
 * view so the wording never drifts.
 */
import { Chip } from "@/components/ui/chip";
import type { ChangesetCost } from "@/lib/domain/types";

export const SIMULATED_LABEL = "Simulated: not billed";

export function SimulatedChip({ className }: { className?: string }) {
  return (
    <Chip tone="info" className={className} title="Sandbox and LocalStack run nothing billable. The figure is what the same system would cost on the priced cloud.">
      {SIMULATED_LABEL}
    </Chip>
  );
}

/** Small "Estimate" / "Flat-rate fallback" chip plus the simulated chip when relevant. */
export function CostBasisChips({ cost, className }: { cost?: Pick<ChangesetCost, "basis" | "simulated" | "label"> | null; className?: string }) {
  if (!cost) return <Chip className={className}>Estimate</Chip>;
  return (
    <span className={["inline-flex flex-wrap items-center gap-1", className].filter(Boolean).join(" ")}>
      {cost.simulated ? <SimulatedChip /> : null}
      <Chip tone={cost.basis === "flat_fallback" ? "warn" : "neutral"} title={cost.label}>
        {cost.basis === "flat_fallback" ? "Flat-rate fallback" : "Estimate"}
      </Chip>
    </span>
  );
}

/** One-line provenance under a figure. */
export function CostProvenance({ cost, className }: { cost?: Pick<ChangesetCost, "label"> | null; className?: string }) {
  if (!cost) return null;
  return <p className={["text-[12px] text-ink-faint", className].filter(Boolean).join(" ")}>{cost.label}</p>;
}
