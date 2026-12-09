import { plural } from "@/lib/format";
import type { Approval, Environment, Role } from "@/lib/types";

export const approvalKindLabel = (approval: Pick<Approval, "kind">) => (approval.kind === "navigator_step" ? "Navigator step" : "Deployment");

/** "2 changes are waiting on a decision." */
export const waitingSentence = (count: number) => `${plural(count, "change")} ${count === 1 ? "is" : "are"} waiting on a decision.`;

/** "1 targets production." — said only when it is true. */
export function productionSentence(approvals: Approval[], environments: Environment[]): string | undefined {
  const production = new Set(environments.filter((environment) => environment.class === "production").map((environment) => environment.id));
  const count = approvals.filter((approval) => approval.environmentId && production.has(approval.environmentId)).length;
  if (count === 0) return undefined;
  return count === approvals.length && count > 1 ? "All target production." : `${count} ${count === 1 ? "targets" : "target"} production.`;
}

/** Said once above the list, so a viewer knows before opening one. */
export const readerNote = (role: Role | null | undefined) =>
  role === "viewer" ? "You can read these. Deciding needs a higher role than viewer in this workspace." : role === null ? "You can read these. Sign in to decide." : undefined;
