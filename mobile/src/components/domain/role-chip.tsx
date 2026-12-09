import { Chip } from "@/components/ui";
import { titleCase } from "@/lib/format";
import type { Role } from "@/lib/types";

/**
 * A workspace role. With `needs` it reads "Needs editor" — the role an action
 * demands — and `missing` tones it as a shortfall when the caller lacks it.
 */
export function RoleChip({ role, needs = false, missing = false }: { role: Role; /** phrase it as a requirement: "Needs editor" */ needs?: boolean; /** the caller does not hold this role */ missing?: boolean }) {
  return <Chip label={needs ? `Needs ${role}` : titleCase(role)} tone={missing ? "err" : "neutral"} outline={role === "viewer" && !missing} />;
}
