"use client";
/**
 * S5 project views — the running system of the selected environment, read
 * once per screen: the deployed revision (what is actually running, not the
 * working copy), scoped health, a status per node (PLAN D6 via
 * `serviceStatus`), the provider, and the service the summary tiles talk about.
 *
 * Every S5 screen (07, 09, 10, 27) reads the project through this hook so they
 * cannot disagree about what runs or how it is labelled.
 */
import { useMemo, useState } from "react";
import { useEnvironmentHealth, type EnvironmentHealth } from "./environment-health";
import { useJson, type ApiError } from "@/lib/client/api";
import type { Deployment, Environment, Revision } from "@/lib/domain/types";
import { useSelectedEnv, type ProjectPayload } from "@/components/screens/project-data";
import { useShell } from "@/components/shell/shell-context";
import { useProjectData } from "@/components/shell/project-context";
import { isSimulatedProvider } from "@/components/cost/cost-provenance";
import { serviceStatus, type ServiceStatusView } from "@/lib/view/service-status";
import { primaryServiceId, runningNodes, type RunningNode } from "@/lib/view/project-views-model";
import { recordedReleaseRow, type ReleaseHistoryReply } from "@/lib/view/recorded-deployment";
import type { NodeRef } from "@/lib/stubs/shared";

/** Health polls at this base rate; `useJson` slows down while nothing changes. */
export const RUNNING_HEALTH_MS = 5000;

export interface RunningSystem {
  data: ProjectPayload;
  env: Environment | undefined;
  projectId: string;
  slug: string;
  /** the deployed revision, once loaded; undefined when not deployed */
  running: Revision | undefined;
  runningLoading: boolean;
  runningError: ApiError | undefined;
  retryRunning: () => void;
  /** true when the environment has a deployed revision */
  deployed: boolean;
  health: EnvironmentHealth | undefined;
  healthError: ApiError | undefined;
  /** services then resources of the running manifest */
  nodes: RunningNode[];
  /** the same nodes in the shape the stubs take */
  nodeRefs: NodeRef[];
  /** node id → D6 status */
  statuses: Record<string, ServiceStatusView>;
  /** the service the tiles name ("API") */
  primaryServiceId: string | undefined;
  provider: { id: string | undefined; name: string; sandbox: boolean; simulated: boolean };
  /** newest deployment of this environment (from the bootstrap) */
  latestDeployment: Deployment | undefined;
  /** Successful run for the environment’s recorded revision. Not proof of current serving. */
  recordedDeployment?: Deployment;
  /** a stable "now" for time-aware stubs, captured when the screen mounted */
  now: string;
}

export function useRunningSystem(): RunningSystem {
  const { data, env, projectId, slug } = useSelectedEnv();
  const { boot } = useShell();
  const { deployments } = useProjectData();
  const [now] = useState(() => new Date().toISOString());

  const deployedRevisionId = env?.deployedRevisionId;
  const revision = useJson<{ revision: Revision }>(deployedRevisionId ? `/api/revisions/${deployedRevisionId}` : null);
  const running = revision.data?.revision.id === deployedRevisionId && revision.data?.revision.projectId === projectId ? revision.data.revision : undefined;

  const healthRead = useEnvironmentHealth(env?.id, deployedRevisionId, RUNNING_HEALTH_MS);
  const health = healthRead.data;
  const connection = boot?.connections.find((c) => c.id === env?.connectionId);
  const providerId = health?.provider.id ?? connection?.provider;
  const providerName =
    boot?.providers.find((p) => p.id === providerId)?.displayName ?? health?.provider.displayName ?? providerId ?? "this provider";

  const nodes = useMemo(() => runningNodes(running?.manifest), [running]);
  const statuses = useMemo(() => {
    const out: Record<string, ServiceStatusView> = {};
    for (const n of nodes)
      out[n.id] = serviceStatus({
        node: n,
        nodeType: n.nodeType,
        environment: env,
        deployedManifest: running?.manifest,
        health,
      });
    return out;
  }, [nodes, env, running, health]);
  const nodeRefs = useMemo(() => nodes.map((n) => ({ id: n.id, name: n.name, kind: n.kind })), [nodes]);

  const latestDeployment = useMemo(
    () =>
      deployments
        .filter((d) => d.projectId === projectId && d.environmentId === env?.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0],
    [deployments, projectId, env?.id]
  );

  const latestIsRecorded = !!deployedRevisionId && latestDeployment?.revisionId === deployedRevisionId &&
    latestDeployment.status === "succeeded";
  const workspaceId = boot?.workspace?.id;
  // Bootstrap only retains the newest attempt. Fetch one historical row, scoped
  // to the current environment pointer, not a page of unrelated release logs.
  const scope = workspaceId && projectId && env?.id && deployedRevisionId
    ? { workspaceId, projectId, environmentId: env.id, revisionId: deployedRevisionId } : undefined;
  const history = useJson<ReleaseHistoryReply>(scope && !latestIsRecorded
    ? `/api/environments/${encodeURIComponent(scope.environmentId)}/deployments?recorded=${encodeURIComponent(scope.revisionId)}&limit=1` : null);
  const recordedDeployment = latestIsRecorded ? latestDeployment : recordedReleaseRow(scope, history.error ? undefined : history.data);

  return {
    data,
    env,
    projectId,
    slug,
    running,
    runningLoading: Boolean(deployedRevisionId) && !running && !revision.error,
    runningError: revision.error,
    retryRunning: revision.refresh,
    deployed: Boolean(deployedRevisionId),
    health,
    healthError: healthRead.error,
    nodes,
    nodeRefs,
    statuses,
    primaryServiceId: primaryServiceId(running?.manifest),
    provider: {
      id: providerId,
      name: providerName,
      sandbox: providerId === "sandbox",
      simulated: isSimulatedProvider(providerId),
    },
    latestDeployment,
    recordedDeployment,
    now,
  };
}
