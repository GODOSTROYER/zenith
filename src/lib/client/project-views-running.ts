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
import {overviewHealthRead,type OverviewHealthRead} from "@/lib/view/overview-health-read";
import {useOverviewHealthWindow} from "./overview-health-window";
import { useJson, type ApiError } from "@/lib/client/api";
import type { Deployment, Environment, Revision } from "@/lib/domain/types";
import { useSelectedEnv, type ProjectPayload } from "@/components/screens/project-data";
import { useShell } from "@/components/shell/shell-context";
import { useProjectData } from "@/components/shell/project-context";
import { isSimulatedProvider } from "@/components/cost/cost-provenance";
import { serviceStatus, type ServiceStatusView } from "@/lib/view/service-status";
import { primaryServiceId, runningNodes, type RunningNode } from "@/lib/view/project-views-model";
import { isOverviewEnvironment, latestOverviewAttempt, overviewRevisionSnapshot, reviewRecordId } from "@/lib/view/overview-record-scope";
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
  overviewHealthRead?: OverviewHealthRead;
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
  const { data, env: initialEnv, projectId, slug } = useSelectedEnv();
  const { boot } = useShell();
  const { deployments, selectedEnvId } = useProjectData();
  const env = boot?.workspace?.id === data.project.workspaceId && isOverviewEnvironment(initialEnv,projectId)
    && selectedEnvId===initialEnv.id ? initialEnv : undefined;
  const [now] = useState(() => new Date().toISOString());

  const deployedRevisionId = env?.deployedRevisionId;
  const revision = useJson<{revision:Revision}>(reviewRecordId(deployedRevisionId) ? `/api/revisions/${encodeURIComponent(deployedRevisionId)}` : null);
  const running = !revision.error ? overviewRevisionSnapshot(revision.data?.revision,projectId,deployedRevisionId) : undefined;

  const healthAuthorized=!!boot?.workspace?.id && data.project?.workspaceId===boot.workspace.id && env?.projectId===projectId
    && running?.id===deployedRevisionId && !!running && !revision.error;
  const healthRead = useEnvironmentHealth(healthAuthorized ? env?.id : undefined,healthAuthorized ? deployedRevisionId : undefined,RUNNING_HEALTH_MS);
  const health = healthAuthorized ? healthRead.data : undefined;
  const connectionMatches = boot?.connections?.filter((c) => c.id === env?.connectionId && c.workspaceId===boot.workspace?.id)??[];
  const connection = connectionMatches.length===1 ? connectionMatches[0] : undefined;
  // Provider identity comes from this workspace’s selected binding, never from an old health reply.
  const providerId = connection?.provider;
  const providerName =
    boot?.providers.find((p) => p.id === providerId)?.displayName ?? providerId ?? "this provider";

  const nodes = useMemo(() => runningNodes(running?.manifest), [running]);
  const healthScope=healthAuthorized && env && deployedRevisionId && boot?.workspace ? {workspaceId:boot.workspace.id,projectId,environmentId:env.id,
    revisionId:deployedRevisionId,connectionId:connection?.id,localSandbox:env.class==="sandbox"&&connection?.provider==="sandbox"&&!connection.revokedAt&&connection.status==="healthy"&&(!env.target||env.target.provider==="sandbox")} : undefined;
  const sample=overviewHealthRead(healthScope,health,healthRead.loading,!!healthRead.error,
    nodes.filter(n=>n.nodeType==="service"&&n.ownership!=="referenced"&&n.ownership!=="external").map(n=>n.id),Date.now());
  const overviewHealth=useOverviewHealthWindow(sample,JSON.stringify([healthScope?.workspaceId,healthScope?.projectId,env?.id,deployedRevisionId,connection?.id]));

  const statuses = useMemo(() => {
    const out: Record<string, ServiceStatusView> = {};
    // Never turn a raw/missing service value, another revision, or a stale simulation into a green node.
    const safeHealth=overviewHealth.state==="simulated" ? {simulated:true,services:Object.fromEntries(
      Object.entries(overviewHealth.samples).map(([id,h])=>[id,{status:h.state,replicasReady:h.ready,replicasDesired:h.desired}]))} : undefined;
    for (const n of nodes)
      out[n.id] = serviceStatus({
        node: n,
        nodeType: n.nodeType,
        environment: env,
        deployedManifest: running?.manifest,
        health:safeHealth,
      });
    return out;
  }, [nodes, env, running, overviewHealth]);
  const nodeRefs = useMemo(() => nodes.map((n) => ({ id: n.id, name: n.name, kind: n.kind })), [nodes]);

  const latestDeployment = useMemo(()=>latestOverviewAttempt(deployments,projectId,env?.id),[deployments,projectId,env?.id]);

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
    // An answered but malformed/foreign snapshot isn't a permanently pending read.
    runningLoading: reviewRecordId(deployedRevisionId) && !running && !revision.error && !revision.data && revision.loading,
    runningError: revision.error,
    retryRunning: revision.refresh,
    deployed: Boolean(deployedRevisionId),
    health,
    healthError: healthRead.error,
    overviewHealthRead: overviewHealth,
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
