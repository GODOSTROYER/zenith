import { Chip } from "@/components/ui";

/** Marks a cost as an estimate. Zenith prices from tables; it does not read a bill. */
export function EstimateChip() {
  return <Chip label="Estimate" tone="neutral" outline />;
}
