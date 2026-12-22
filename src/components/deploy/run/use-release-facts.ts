"use client";
/**
 * Everything the run, result and stopped pages say about a deployment that
 * is not on the deployment record itself, read from the project payload and
 * the workspace bootstrap: revision numbers and the change title, the
 * deployment's own environment (which need not be the one the shell has
 * selected), what is live there now, the provider and region, the monthly
 * estimate, and the address.
 */
import { rehearsalRunId } from "@/lib/view/serving-address";
import { useMemo } from "react";
import type { Deployment, Environment } from "@/lib/domain/types";
import { useProjectData } from "@/components/shell/project-context";
import { useShell } from "@/components/shell/shell-context";
import { isSimulatedProvider } from "@/components/cost/cost-provenance";
import { deploymentOutcome, type DeploymentOutcome } from "@/lib/view/deploy-phases";
import { isDeploymentRehearsal } from "@/lib/view/deployment-result";
import { isRollbackDeployment, releaseAddress, type ReleaseAddress } from "@/lib/view/deploys-run";
import type { ManifestGraph } from "@/lib/view/manifest-shape";

export interface ReleaseFacts {
  environment: Environment | undefined;
  envName: string;
  isProd: boolean;
  /** this deployment's revision number */
  revisionNumber: number | undefined;
  /** the revision live before it started */
  previousNumber: number | undefined;
  /** the revision live in its environment now (null = nothing live) */
  liveNumber: number | null;
  /** this deployment's revision is the one live now */
  isLiveNow: boolean;
  /** the revision message, else the change summary */
  title: string;
  /** the change summary when the title is the message */
  subtitle: string | undefined;
  rollback: boolean;
  outcome: DeploymentOutcome;
  providerName: string | undefined;
  /** the environment's provider runs nothing real (Sandbox) — undefined until bootstrap lands */
  envSimulated: boolean | undefined;
  region: string | undefined;
  monthlyUsd: number | undefined;
  costSimulated: boolean;
  address: ReleaseAddress | null;
  /** the working manifest (where "Fix health check" looks the failed step's service up) */
  manifest: ManifestGraph;
  slug: string;
  projectId: string;
}

export function useReleaseFacts(deployment: Deployment | null): ReleaseFacts | null {
  const { project, environments, revisions, changesets } = useProjectData();
  const { boot } = useShell();
  return useMemo(() => {
    if (!deployment) return null;
    const environment = environments.find((e) => e.id === deployment.environmentId);
    const number = (id?: string) => (id ? revisions.find((r) => r.id === id)?.number : undefined);
    const revision = revisions.find((r) => r.id === deployment.revisionId);
    const liveId = environment?.deployedRevisionId;
    const connection = boot?.connections.find((c) => c.id === environment?.connectionId);
    const provider = connection ? boot?.providers.find((p) => p.id === connection.provider) : undefined;
    const envSimulated = isDeploymentRehearsal(deployment, connection?.provider);
    const cost = environment ? changesets[environment.id]?.cost : undefined;
    const manifest: ManifestGraph = project.workingManifest;
    const message = revision?.message?.trim();
    const title = message || deployment.changeSummary || "Deployment";
    const subtitle = message && deployment.changeSummary && deployment.changeSummary !== message ? deployment.changeSummary : undefined;
    return {
      environment,
      envName: environment?.name ?? "This environment",
      isProd: environment?.class === "production",
      revisionNumber: revision?.number,
      previousNumber: number(deployment.previousRevisionId),
      liveNumber: liveId ? (number(liveId) ?? null) : null,
      isLiveNow: Boolean(liveId && liveId === deployment.revisionId),
      title,
      subtitle,
      rollback: isRollbackDeployment(deployment as Deployment & { rollbackOf?: string }),
      outcome: deploymentOutcome(deployment, environment),
      providerName: provider?.displayName ?? connection?.label,
      envSimulated,
      region: environment?.region ?? connection?.region,
      monthlyUsd: cost?.currentMonthlyUsd,
      costSimulated: Boolean(cost?.simulated ?? isSimulatedProvider(connection?.provider)),
      address: releaseAddress(deployment.outputs, undefined, envSimulated, rehearsalRunId(deployment)),
      manifest,
      slug: project.slug,
      projectId: project.id,
    };
  }, [deployment, environments, revisions, changesets, boot, project]);
}
