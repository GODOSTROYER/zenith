"use client";
/**
 * S5 project views — the running system of the selected environment, read
 * once per screen: the deployed revision (what is actually running, not the
 * working copy), health (simulated only on the Sandbox), a status per node (PLAN D6 via
 * `serviceStatus`), the provider, and the service the summary tiles talk about.
 *
 * Every S5 screen (07, 09, 10, 27) reads the project through this hook so they
 * cannot disagree about what runs or how it is labelled.
 */
import { useMemo, useState } from "react";
import { useJson, type ApiError } from "@/lib/client/api";
import type { Deployment, Environment, Revision } from "@/lib/domain/types";
import { useSelectedEnv, type ProjectPayload } from "@/components/screens/project-data";
import { useShell } from "@/components/shell/shell-context";
import { useProjectData } from "@/components/shell/project-context";
import { isSimulatedProvider } from "@/components/cost/cost-provenance";
import { serviceStatus, type HealthPayloadLike, type ServiceStatusView } from "@/lib/view/service-status";
import { primaryServiceId, runningNodes, type RunningNode } from "@/lib/view/project-views-model";
import type { SignalUnavailable } from "@/lib/view/project-views-signals";
import type { NodeRef } from "@/lib/stubs/shared";

/** Health polls at this base rate; `useJson` slows down while nothing changes. */
export const RUNNING_HEALTH_MS = 5000;

export interface HealthPayload extends HealthPayloadLike {
  environmentId: string;
  provider: { id: string; displayName: string };
  generatedBy: string | null;
  /** why no health answered, when none did; `services` is then empty */
  unavailable?: SignalUnavailable | null;
  /** deployed services whose health could not be read, each with its reason */
  unknown?: Record<string, SignalUnavailable>;
}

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
  health: HealthPayload | undefined;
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

  const healthRead = useJson<HealthPayload>(env?.id && deployedRevisionId ? `/api/health/${env.id}` : null, RUNNING_HEALTH_MS);

  const health = healthRead.data?.environmentId === env?.id ? healthRead.data : undefined;
  const connection = boot?.connections.find((c) => c.id === env?.connectionId);
  const providerId = health?.provider.id ?? connection?.provider;
  const providerName =
    boot?.providers.find((p) => p.id === providerId)?.displayName ?? health?.provider.displayName ?? providerId ?? "this provider";

  const nodes = useMemo(() => runningNodes(running?.manifest), [running]);
  const statuses = useMemo(() => {
    const out: Record<string, ServiceStatusView> = {};
    for (const n of nodes) {
      const status = serviceStatus({ node: n, nodeType: n.nodeType, environment: env, deployedManifest: running?.manifest, health });
      const unread = n.nodeType === "service" ? health?.unknown?.[n.id] ?? health?.unavailable : undefined;
      // "Deployed" is all that is known; the reason says why there is no health behind it.
      out[n.id] = status.healthChecked === false && unread ? { ...status, reason: unread.message } : status;
    }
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
    now,
  };
}
