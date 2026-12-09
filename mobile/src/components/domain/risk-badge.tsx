import { Chip } from "@/components/ui";
import { titleCase } from "@/lib/format";
import type { Risk } from "@/lib/types";

/** Risk label for changes, actions and Navigator steps. Low stays quiet; medium and high carry status tone. */
export function RiskBadge({ risk }: { risk: Risk }) {
  return <Chip label={`${titleCase(risk)} risk`} tone={risk === "high" ? "err" : risk === "medium" ? "warn" : "neutral"} />;
}
