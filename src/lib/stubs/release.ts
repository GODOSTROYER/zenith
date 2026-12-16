/**
 * Release-draft stubs — slice S4 (48 Release draft), also S7 (14 Review
 * changes: Discard).
 *
 * The draft is `Project.workingManifest`; the changeset against each
 * environment is real. Missing: undoing one node's draft changes, and
 * discarding the whole draft back to the deployed revision. "Who can deploy"
 * and "request approval" live in `approvals` (aliases release.deployers,
 * release.requestApproval).
 */
import { writeStub } from "./define";

const revertNode = writeStub<[projectId: string, environmentId: string, nodeId: string]>({
  id: "release.revertNode",
  kind: "write",
  summary:
    "Undo the draft changes to one node relative to an environment's deployed revision: restore the node (and its bindings) from the deployed manifest, or remove it when it is new in the draft. Plan-first draft edit via project.updateManifest with expectedHash. Old name: draft.revertNode.",
  screens: ["48"],
  replaceWith: "system.removeService / system.removeResource (exact only for nodes new in the draft) + GET /api/revisions/:id",
  label: "Undoing changes to one deployed service isn't available yet — only new services can be removed",
});

const discardDraft = writeStub<[projectId: string, environmentId: string]>({
  id: "release.discardDraft",
  kind: "write",
  summary:
    "Reset the working copy to what an environment runs: project.updateManifest { manifest: deployed revision's manifest, expectedHash } (empty manifest when never deployed). The plan lists everything that will be lost. Old name: project.discardDraft.",
  screens: ["14", "48"],
  replaceWith: "project.updateManifest (src/lib/actions/defs/project-manifest.ts) + GET /api/revisions/:id",
  label: "Discarding the whole draft isn't available yet — remove changes one at a time",
});

export const release = { revertNode, discardDraft } as const;
