import { Chip } from "@/components/ui";
import type { ProviderAvailability, ProviderId } from "@/lib/types";

import { availabilityLabel } from "./status";

/**
 * How real a provider is today. Only "Available" is filled; everything short
 * of that is an outline, so a preview or a plan never looks like a shipped thing.
 */
export function ProviderBadge({ availability }: { provider?: ProviderId; availability: ProviderAvailability }) {
  return <Chip label={availabilityLabel(availability)} tone={availability === "available" ? "ok" : availability === "preview" ? "info" : "neutral"} outline={availability !== "available"} />;
}
