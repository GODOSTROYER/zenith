/**
 * The no-lock-in export: real Terraform/OpenTofu for this environment.
 * Exports the deployed revision when there is one, otherwise the working copy
 * (labelled, so the caller never mistakes one for the other).
 */
import { q, revisionManifestAsync } from "@/lib/db/store";
import { v1View } from "@/lib/resources/upgrade";
import { getProvider, providerRegistry } from "@/lib/providers/types";
import { declaredAwsAddresses } from "@/lib/providers/aws/terraform/resource-addresses";
import { previewManifest } from "@/lib/planning/redacted-export";
import { contentHash } from "@/lib/domain/types";
import { planningEnvironment } from "@/lib/planning/scoped-environment";
import { ApiError, notFound, route } from "@/lib/server/context";

export const dynamic = "force-dynamic";

export const GET = route<{ id: string }>(async (req, { id }) => {
  const { environment: env, project, workspace } = planningEnvironment(id);
  const query = new URL(req.url).searchParams;
  const source = query.get("source");
  const view = query.get("view");
  const working = source === "working";
  const onlyAddresses = view === "addresses";
  const deployedPreview = source === "deployed" && view === "preview";
  if ((source !== null && !working && !deployedPreview)
    || (view !== null && !onlyAddresses && !deployedPreview)
    || (onlyAddresses && !working))
    throw new ApiError("Unsupported export source or view.", 400);

  const hash = working ? contentHash(project.workingManifest) : undefined;
  if (working && !query.get("expectedHash"))
    throw new ApiError("A working-copy preview requires its exact draft hash.", 400);
  if (working && query.get("expectedHash") !== hash)
    throw new ApiError("The draft changed while you opened the export.", 409, { fix: "Reload the plan for the current draft." });
  if (deployedPreview && !query.get("expectedRevisionId"))
    throw new ApiError("A deployed preview requires the selected revision.", 400);
  if (deployedPreview && query.get("expectedRevisionId") !== env.deployedRevisionId)
    throw new ApiError("The deployed revision changed while you opened the preview.", 409, { fix: "Reload the plan for the running revision." });

  const connection = q.connection(env.connectionId);
  if (!connection || connection.workspaceId !== workspace.id)
    throw new ApiError(`Environment "${env.name}" has no cloud connection.`, 400, {
      fix: "Connect a cloud in workspace settings, then re-point this environment at it.",
    });

  if (!providerRegistry().has(connection.provider))
    throw new ApiError(`Provider "${connection.provider}" is not registered on this server.`, 500, {
      fix: "Restart the dev server; if it persists the provider adapter failed to load.",
    });
  const provider = getProvider(connection.provider);

  if (provider.availability === "planned")
    throw new ApiError(
      `${provider.displayName} is planned, not implemented — Zenith cannot generate an export bundle for it yet.`,
      400,
      { fix: "Export from a Sandbox or AWS (Preview) environment; both emit runnable infrastructure code." }
    );

  const deployed = !working && env.deployedRevisionId ? q.revision(env.deployedRevisionId) : undefined;
  if (!working && env.deployedRevisionId && deployed?.projectId !== project.id)
    throw notFound("The deployed revision", "Reopen the environment and verify its revision.");
  const manifest = deployed ? await revisionManifestAsync(deployed.id) : project.workingManifest;
  if (!manifest) throw notFound("The deployed revision manifest", "Reopen the environment and verify its revision.");
  const graph = v1View(manifest);
  if (onlyAddresses) return { addresses: provider.id === "aws" ?
    declaredAwsAddresses(graph, provider.exportBundle(env, graph).files) : {}, manifestHash: hash, provider: provider.id };
  const preview = working || deployedPreview;
  // The no-query portable export retains its established contract; dashboard panes
  // request the non-executable, masked preview explicitly.
  const bundle = provider.exportBundle(env, preview ? previewManifest(graph) : graph);

  return {
    ...bundle,
    provider: provider.id,
    ...(working ? { manifestHash: hash } : {}),
    ...(preview ? { preview:true, previewNote:"Preview only. Inline environment values are hidden and resource settings are omitted; provider defaults may appear. Do not apply these files." } : {}),
    /** honest: says which manifest the files describe */
    source: deployed
      ? { kind: "revision" as const, revisionId: deployed.id, number: deployed.number }
      : { kind: "working" as const, note: working ? "This describes the project’s current working draft, not deployed infrastructure." : "This environment has never been deployed; exporting the working copy." },
  };
});
