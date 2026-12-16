/**
 * Recovery stubs — slice S9 (29 Review recovery), also S6 (37 "Review
 * scaling").
 *
 * Each fix exists on its own — `ops.scaleService` (a draft edit that reaches
 * production only after `deploy.apply`), `ops.restartService` (always
 * simulated), `deploy.rollback`. Nothing composes them into ranked options with
 * their impact, or applies a scale fix end to end.
 */
import { readStub, writeStub } from "./define";
import type { BeforeAfter } from "./shared";

export type RecoveryKind = "scale" | "restart" | "restore_revision";

export interface RecoveryOption {
  kind: RecoveryKind;
  /** "Scale the API" */
  title: string;
  /** "3 to 4 instances · +$8/mo" */
  detail: string;
  suggested: boolean;
  /** the action and input the option runs */
  action: { actionId: "ops.scaleService" | "ops.restartService" | "deploy.rollback"; input: Record<string, unknown> };
  /** true when applying it deploys a new revision ("This deploys a new revision.") */
  deploys: boolean;
  /** "Expected impact · Monthly estimate" rows */
  impact: BeforeAfter[];
  /** primary button text ("Scale to 4 instances", "Restart service", "Review restore") */
  cta: string;
}

const options = readStub(
  {
    id: "recovery.options",
    kind: "read",
    summary:
      "Ranked recovery options for one service in an environment — scale out, restart, restore an earlier revision — each with the action and input it runs, whether it deploys, its expected impact (capacity, service and project monthly estimate from the action plans and revisions.estimate) and which one the incident assessment suggests.",
    screens: ["29", "37"],
    replaceWith: "planAction ops.scaleService / ops.restartService / deploy.rollback (src/lib/actions/defs/{ops,deploy}.ts)",
    label: "Example options — check each plan before you apply it",
  },
  (
    environmentId: string,
    serviceId: string,
    hints: {
      alertEventId?: string;
      serviceName?: string;
      replicas?: number;
      perReplicaUsd?: number;
      projectMonthlyUsd?: number;
      previousRevision?: { id: string; number: number };
    } = {}
  ): RecoveryOption[] => {
    const name = hints.serviceName ?? "API";
    const label = name.length <= 3 ? name.toUpperCase() : name;
    const n = hints.replicas ?? 3;
    const each = hints.perReplicaUsd ?? 8;
    const total = hints.projectMonthlyUsd ?? 65;
    const prev = hints.previousRevision ?? { id: `${environmentId}-revision-1`, number: 1 };
    return [
      {
        kind: "scale",
        title: `Scale the ${label}`,
        detail: `${n} to ${n + 1} instances · +$${each}/mo`,
        suggested: Boolean(hints.alertEventId),
        action: { actionId: "ops.scaleService", input: { serviceId, replicas: n + 1 } },
        deploys: true,
        impact: [
          { label: "Capacity", before: `${n} instances`, after: `${n + 1} instances` },
          { label: `${label} cost`, before: `$${n * each}/mo`, after: `$${(n + 1) * each}/mo` },
          { label: "Project total", before: `$${total}/mo`, after: `$${total + each}/mo` },
        ],
        cta: `Scale to ${n + 1} instances`,
      },
      {
        kind: "restart",
        title: `Restart the ${label}`,
        detail: "Keep the current capacity",
        suggested: false,
        action: { actionId: "ops.restartService", input: { serviceId } },
        deploys: false,
        impact: [{ label: "Project total", before: `$${total}/mo`, after: `$${total}/mo` }],
        cta: "Restart service",
      },
      {
        kind: "restore_revision",
        title: `Restore revision ${prev.number}`,
        detail: "Return to the previous release",
        suggested: false,
        action: { actionId: "deploy.rollback", input: { environmentId, toRevisionId: prev.id } },
        deploys: true,
        impact: [{ label: "Revision", before: "Live", after: `Revision ${prev.number}` }],
        cta: "Review restore",
      },
    ];
  }
);

const apply = writeStub<[environmentId: string, option: Pick<RecoveryOption, "kind" | "action">]>({
  id: "recovery.apply",
  kind: "write",
  summary:
    "Apply a recovery option end to end ({ deploymentId?, result }): for scale, run ops.scaleService then deploy.apply (approval honoured); for restart, ops.restartService; for restore, hand over to the rollback review. Until then each action runs on its own from the option's `action`.",
  screens: ["29"],
  replaceWith: "ops.scaleService + deploy.apply; ops.restartService; deploy.rollback",
  label: "Applying a fix in one step isn't available yet — run the option's action and then deploy",
});

export const recovery = { options, apply } as const;
