/**
 * Promotion stubs — slice S9 (26 Compare and promote).
 *
 * `deploy.promote` is real but promotes the source's whole immutable revision
 * (sizes and replicas included). Choosing individual changes needs a new
 * revision composed from the target's deployed manifest plus the chosen items.
 */
import { readStub, writeStub } from "./define";
import { seeded } from "./example";
import type { NodeRef } from "./shared";

export interface PromotionItem {
  nodeId: string;
  name: string;
  /** "v2.0" → "v2.1" */
  fromVersion: string;
  toVersion: string;
  included: boolean;
}

export interface PromotionPlan {
  fromEnvironmentId: string;
  toEnvironmentId: string;
  items: PromotionItem[];
  /** change to the target's monthly estimate ("No change to your monthly production cost.") */
  costDeltaUsd: number;
  projectedMonthlyUsd: number;
  /** what stays as it is in the target */
  staysInTarget: string[];
}

const plan = readStub(
  {
    id: "promotions.plan",
    kind: "read",
    summary:
      "Plan promoting only chosen changes from one environment to another: compose a revision draft from the target's deployed manifest plus the included node changes, and return the items (with version labels), the cost delta and projected monthly estimate, and what stays in the target (data, secrets, domains, sizes).",
    screens: ["26"],
    replaceWith: "deploy.promote (src/lib/actions/defs/promote.ts) — whole revision only",
    label: "Promotes the whole revision — choosing changes isn't available yet",
  },
  (
    fromEnvironmentId: string,
    toEnvironmentId: string,
    includeNodeIds: string[],
    hints: { nodes: NodeRef[]; targetMonthlyUsd?: number }
  ): PromotionPlan => ({
    fromEnvironmentId,
    toEnvironmentId,
    items: hints.nodes.map((n) => {
      const r = seeded("promotions.plan", fromEnvironmentId, n.id);
      const major = r.int(1, 2);
      const minor = r.int(0, 8);
      return { nodeId: n.id, name: n.name, fromVersion: `v${major}.${minor}`, toVersion: `v${major}.${minor + 1}`, included: includeNodeIds.includes(n.id) };
    }),
    costDeltaUsd: 0,
    projectedMonthlyUsd: hints.targetMonthlyUsd ?? 65,
    staysInTarget: ["Data", "Secrets", "Domains", "Service sizes"],
  })
);

const promoteSelected = writeStub<[input: { fromEnvironmentId: string; toEnvironmentId: string; includeNodeIds: string[] }]>({
  id: "promotions.promoteSelected",
  kind: "write",
  summary:
    "Promote only the chosen changes: snapshot the composed revision and deploy it to the target through deploy.apply (approval and typed confirmation honoured).",
  screens: ["26"],
  replaceWith: "deploy.promote (whole revision)",
  label: "Choosing which changes to promote isn't available yet — promote the whole revision",
});

export const promotions = { plan, promoteSelected } as const;
