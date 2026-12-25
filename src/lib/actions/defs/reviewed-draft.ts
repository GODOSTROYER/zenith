import { z } from "zod";
import { defineAction, type ActionContext, type ActionPlan } from "@/lib/actions/core";
import { contentHash } from "@/lib/domain/types";
import { isPostgres, revisionManifestAsync, q, save } from "@/lib/db/store";
import { environmentPricer } from "@/lib/cost/environment";
import { diffManifests } from "@/lib/domain/graph";
import { appendCatalogShape, TEMPLATE_IDS, validCatalogImage } from "@/lib/planning/catalog-graph";
import { emptyDraftOf, revertDraftNode, v2DraftMetadataChanged } from "@/lib/planning/reviewed-draft";
import { assertWithinCeilings, manifestLossNote, requireEnvironment, requireProject, requireRevision } from "./_shared";
import { parseEditableManifest } from "./_manifest";

const Scope = z.object({
  projectId: z.string().min(1), environmentId: z.string().min(1),
  expectedHash: z.string().min(1).max(128),
});
const Input = z.discriminatedUnion("operation", [
  Scope.extend({ operation: z.literal("catalog-template"), template: z.enum(TEMPLATE_IDS),
    image: z.string().refine(validCatalogImage, "Use a container image reference without credentials.") }),
  Scope.extend({ operation: z.literal("revert-node"), nodeId: z.string().min(1), expectedRevisionId: z.string().min(1) }),
  Scope.extend({ operation: z.literal("discard"), expectedRevisionId: z.string().min(1).nullable() }),
]);
type Input = z.infer<typeof Input>;

function load(ctx: ActionContext, input: Input) {
  const project = requireProject(ctx, input.projectId);
  const env = requireEnvironment(ctx, input.environmentId);
  if (env.projectId !== project.id || (ctx.environmentId && ctx.environmentId !== env.id))
    throw new Error("That environment is not in the selected project.");
  if (ctx.projectId && requireProject(ctx, ctx.projectId).id !== project.id)
    throw new Error("That project is not in the selected scope.");
  if (contentHash(project.workingManifest) !== input.expectedHash)
    throw new Error("The project draft changed. Reload the review and confirm the latest draft.");
  if (input.operation !== "catalog-template" && (env.deployedRevisionId ?? null) !== input.expectedRevisionId)
    throw new Error("The running revision changed. Reload the review before applying any draft edits.");
  return { project, env };
}

async function prepare(ctx: ActionContext, input: Input) {
  const { project, env } = load(ctx, input);
  // PostgreSQL's project row CAS does not also compare the baseline environment
  // row. Do not promise review of an atomic live revision across separate rows.
  if (input.operation !== "catalog-template" && isPostgres())
    throw new Error("This store cannot atomically pin the deployed revision while editing the working copy. This review is read-only here.");
  const before = project.workingManifest;
  const warnings = ["This is a project-wide draft edit. It cannot change a running environment."];
  let next;
  let summary: string;
  if (input.operation === "catalog-template") {
    next = appendCatalogShape(before, input.template, input.image);
    summary = "Add the selected template to the working draft.";
    warnings.push("Uses the supplied image. Review container configuration before deploying; no public route is added.");
  } else {
    const revisionId = input.expectedRevisionId;
    const revision = revisionId ? requireRevision(ctx, revisionId) : undefined;
    if (revision && revision.projectId !== project.id) throw new Error("The deployed revision does not belong to this project.");
    const baseline = revision ? await revisionManifestAsync(revision.id) : undefined;
    if (revision && !baseline) throw new Error("The running revision manifest is unavailable. No draft can be safely restored.");
    if (input.operation === "discard") {
      if (!baseline && q.environmentsOf(project.id).some(other => other.deployedRevisionId || other.activeDeploymentId))
        throw new Error("This environment has no deployed revision, but the project has a deployed or in-progress revision. Wait for that deployment or choose an environment with a deployed revision before discarding.");
      next = baseline ? structuredClone(baseline) : emptyDraftOf(before);
      if (v2DraftMetadataChanged(before,next))
        throw new Error("This discard would change manifest-version or V2-only settings, functions, placement or policies. Review those separately in Manifest Source.");
      summary = baseline ? `Replace the working draft with revision ${revision!.number}.` : "Clear the draft for this never-deployed project.";
    } else {
      if (!baseline) throw new Error("There is no deployed revision for this node.");
      next = revertDraftNode(before, baseline, input.nodeId);
      summary = "Restore the selected node and its connections in the working draft.";
    }
  }
  const parsed = parseEditableManifest(next);
  if (!parsed.ok) throw new Error("The resulting draft is not valid. Resolve manifest references and settings in Source before trying again.");
  const after = parsed.manifest;
  assertWithinCeilings(before, after);
  const change = diffManifests(before, after, environmentPricer(env));
  const risk = input.operation === "discard" ? "high" : "medium";
  const loss = manifestLossNote(before, after).trim();
  const plan: ActionPlan = {
    summary, details: change.items.map(item => item.explanation),
    costDeltaUsd: change.totalCostDeltaUsd, risk, requiresApproval: false,
    warnings: [...warnings, ...(loss ? [loss] : []), ...change.warnings],
  };
  return { plan, after };
}

defineAction({
  id: "project.editReviewedDraft",
  title: "Review a scoped draft edit",
  category: "system",
  risk: "high",
  requiredRole: "editor",
  mutates: true,
  input: Input,
  async plan(ctx, input) {
    return (await prepare(ctx, input)).plan;
  },
  async execute(ctx, input) {
    // Deep clone/validate/pricing are pure. Re-check at the point the draft changes,
    // after any revision snapshot read. No provider, deployment or revision is written.
    if (ctx.actor.type !== "user")
      return { ok: false, summary: "Use the dashboard review to confirm this draft change." };
    const { after } = await prepare(ctx, input);
    const { project } = load(ctx, input);
    project.workingManifest = after;
    save();
    return { ok: true, summary: "Draft updated. Nothing was deployed.", data: { manifestHash: contentHash(after) } };
  },
});
