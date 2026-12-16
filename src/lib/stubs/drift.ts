/**
 * Drift stubs — slice S4 (47 Infrastructure drift, 49 readiness "Review").
 *
 * Drift detection is real and read-only (`GET /api/environments/[id]/drift`,
 * `src/lib/drift`). Resolving a difference is not: there is no one-step
 * "keep the live value" draft edit and no targeted "restore this setting"
 * remediation (LIMITATIONS §Drift).
 */
import { readStub, writeStub } from "./define";

export interface DriftRestorePreview {
  nodeId: string;
  field: string;
  /** value running now ("debug") */
  from: string;
  /** value saved in Zenith ("info") */
  to: string;
  costDeltaUsd: number;
  /** what changes for users: "Return the running API to standard logging. New debug messages will stop." */
  affects: string;
}

const previewRestore = readStub(
  {
    id: "drift.previewRestore",
    kind: "read",
    summary:
      "Preview restoring one drifted field to the saved value: running value → saved value, the monthly cost delta, and one sentence on what changes. Built from DriftItem.fields plus a priced plan of the restore.",
    screens: ["47"],
    replaceWith: "GET /api/environments/[id]/drift (DriftItem.fields expected/observed)",
    label: "Example preview",
  },
  (_environmentId: string, nodeId: string, field: string): DriftRestorePreview => ({
    nodeId,
    field,
    from: "debug",
    to: "info",
    costDeltaUsd: 0,
    affects: "Return the running API to standard logging. New debug messages will stop.",
  })
);

const restore = writeStub<[environmentId: string, nodeId: string, fields: string[]]>({
  id: "drift.restore",
  kind: "write",
  summary:
    "Return drifted fields of one node to the saved values without changing the draft: plan-first, returns the ActionResult with the remediation { deploymentId }. Redeploying the same revision is refused today (\"already runs this exact system\").",
  screens: ["47"],
  replaceWith: "none — drift is read-only; deploy.rollback / deploy.apply refuse an identical revision",
  label: "Restoring a single setting isn't available yet — redeploy the saved revision",
});

const acceptLive = writeStub<[environmentId: string, nodeId: string, fields: string[]]>({
  id: "drift.acceptLive",
  kind: "write",
  summary:
    "Keep the running value: write the observed values of the drifted fields into the working manifest in one plan-first draft edit (system.setEnvVar / system.updateResource / system.updateService as the field requires). Edits the draft only; deploying it clears the drift.",
  screens: ["47"],
  replaceWith: "system.setEnvVar, system.updateResource, system.updateService (src/lib/actions/defs/system/*)",
  label: "Keeping the live value in one step isn't available yet — edit the setting in the service panel",
});

export const drift = { previewRestore, restore, acceptLive } as const;
