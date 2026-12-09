/**
 * Data hooks — the only way a screen reads or changes data.
 *
 * Reads are React Query queries over the active `ZenithClient`; writes are
 * mutations that invalidate what they touch. Every screen that loads data
 * renders four states: loading (skeleton), error (with its fix), empty,
 * content. Use `query.isPending` for first load, `query.isRefetching` for
 * pull-to-refresh, `query.error` for `<ErrorNote error=…>`.
 */
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import type { AuditScope, ServicePatch } from "@/lib/client/contract";
import { useClient } from "@/lib/session";
import type { AutonomyLevel, Deployment, DeploymentEvent, DeploymentStatus, MetricRange } from "@/lib/types";

export const keys = {
  bootstrap: ["bootstrap"] as const,
  project: (id: string) => ["project", id] as const,
  blueprints: ["blueprints"] as const,
  revisions: (projectId: string) => ["revisions", projectId] as const,
  revision: (id: string) => ["revision", id] as const,
  plan: (projectId: string, environmentId: string, rollbackTo?: string) => ["plan", projectId, environmentId, rollbackTo ?? null] as const,
  deployments: (environmentId: string) => ["deployments", environmentId] as const,
  deployment: (id: string) => ["deployment", id] as const,
  health: (environmentId: string) => ["health", environmentId] as const,
  metrics: (environmentId: string, range: MetricRange, serviceId?: string) => ["metrics", environmentId, range, serviceId ?? null] as const,
  logs: (environmentId: string, serviceId: string) => ["logs", environmentId, serviceId] as const,
  cost: (environmentId: string) => ["cost", environmentId] as const,
  findings: (projectId: string) => ["findings", projectId] as const,
  secrets: (projectId: string) => ["secrets", projectId] as const,
  audit: (scope: AuditScope) => ["audit", scope.projectId ?? null, scope.environmentId ?? null, scope.limit ?? null] as const,
  alerts: (projectId: string) => ["alerts", projectId] as const,
  approvals: ["approvals"] as const,
  navigatorRuns: (projectId: string) => ["navigator-runs", projectId] as const,
  navigatorRun: (id: string) => ["navigator-run", id] as const,
};

const TERMINAL: DeploymentStatus[] = ["succeeded", "failed", "rolled_back", "cancelled"];
export const isTerminal = (status: DeploymentStatus) => TERMINAL.includes(status);

/** Anything that changes what is deployed can move all of these. */
function invalidateAfterChange(qc: QueryClient) {
  for (const root of ["bootstrap", "project", "revisions", "deployments", "deployment", "health", "cost", "plan", "approvals", "audit", "findings", "alerts", "navigator-runs", "navigator-run"])
    void qc.invalidateQueries({ queryKey: [root] });
}

/* --------------------------------- reads ---------------------------------- */

/** The shell payload: workspace, projects, environments, latest deployments, connections, role. */
export function useBootstrap() {
  const client = useClient();
  return useQuery({ queryKey: keys.bootstrap, queryFn: () => client.bootstrap(), refetchInterval: 15_000 });
}

export function useProject(projectId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.project(projectId ?? ""), queryFn: () => client.project(projectId!), enabled: !!projectId });
}

export function useBlueprints() {
  const client = useClient();
  return useQuery({ queryKey: keys.blueprints, queryFn: () => client.blueprints(), staleTime: Infinity });
}

export function useRevisions(projectId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.revisions(projectId ?? ""), queryFn: () => client.revisions(projectId!), enabled: !!projectId });
}

export function useRevision(revisionId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.revision(revisionId ?? ""), queryFn: () => client.revision(revisionId!), enabled: !!revisionId });
}

/** The plan for deploying the working manifest (or rolling back to `rollbackTo`). Always fresh. */
export function useDeployPlan(projectId: string | undefined, environmentId: string | undefined, rollbackTo?: string) {
  const client = useClient();
  return useQuery({
    queryKey: keys.plan(projectId ?? "", environmentId ?? "", rollbackTo),
    queryFn: () => (rollbackTo ? client.planRollback(environmentId!, rollbackTo) : client.planDeploy(projectId!, environmentId!)),
    enabled: !!projectId && !!environmentId,
    staleTime: 0,
    gcTime: 0,
  });
}

export function useDeployments(environmentId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.deployments(environmentId ?? ""), queryFn: () => client.deployments(environmentId!), enabled: !!environmentId });
}

/** One deployment; polls while it is still moving. Pair with `useDeploymentStream` for live logs. */
export function useDeployment(deploymentId: string | undefined) {
  const client = useClient();
  return useQuery({
    queryKey: keys.deployment(deploymentId ?? ""),
    queryFn: () => client.deployment(deploymentId!),
    enabled: !!deploymentId,
    refetchInterval: (query) => (query.state.data && isTerminal(query.state.data.status) ? false : 1500),
  });
}

export interface DeploymentStream {
  /** log lines so far, oldest first */
  logs: { seq: number; ts: string; stepId: string; line: string; stream: "info" | "provider" }[];
  /** true while the stream is open */
  live: boolean;
}

/**
 * Live logs for a deployment. Steps, status and outputs come from
 * `useDeployment` (the stream nudges it to refetch as events arrive).
 */
export function useDeploymentStream(deploymentId: string | undefined): DeploymentStream {
  const client = useClient();
  const qc = useQueryClient();
  const [logs, setLogs] = useState<DeploymentStream["logs"]>([]);
  const [live, setLive] = useState(false);
  const buffer = useRef<DeploymentStream["logs"]>([]);

  useEffect(() => {
    if (!deploymentId) return;
    buffer.current = [];
    setLogs([]);
    setLive(true);
    let flush: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (flush) return;
      // Batch: a burst of events is one render, not one per line.
      flush = setTimeout(() => {
        flush = undefined;
        setLogs(buffer.current.slice());
      }, 120);
    };
    const onEvent = (event: DeploymentEvent) => {
      if (event.type === "log") {
        buffer.current.push({ seq: event.seq, ts: event.ts, stepId: event.stepId, line: event.line, stream: event.stream });
        schedule();
      } else {
        void qc.invalidateQueries({ queryKey: keys.deployment(deploymentId) });
      }
    };
    const unsubscribe = client.subscribeDeployment(deploymentId, onEvent, () => {
      setLive(false);
      invalidateAfterChange(qc);
    });
    return () => {
      if (flush) clearTimeout(flush);
      unsubscribe();
    };
  }, [client, deploymentId, qc]);

  return { logs, live };
}

export function useHealth(environmentId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.health(environmentId ?? ""), queryFn: () => client.health(environmentId!), enabled: !!environmentId, refetchInterval: 20_000 });
}

export function useMetrics(environmentId: string | undefined, range: MetricRange, serviceId?: string) {
  const client = useClient();
  return useQuery({
    queryKey: keys.metrics(environmentId ?? "", range, serviceId),
    queryFn: () => client.metrics(environmentId!, range, serviceId),
    enabled: !!environmentId,
    placeholderData: (previous) => previous,
  });
}

export function useLogs(environmentId: string | undefined, serviceId: string | undefined, opts: { follow?: boolean } = {}) {
  const client = useClient();
  return useQuery({
    queryKey: keys.logs(environmentId ?? "", serviceId ?? ""),
    queryFn: () => client.logs(environmentId!, serviceId!, { limit: 300 }),
    enabled: !!environmentId && !!serviceId,
    refetchInterval: opts.follow ? 3000 : false,
  });
}

export function useCost(environmentId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.cost(environmentId ?? ""), queryFn: () => client.cost(environmentId!), enabled: !!environmentId });
}

export function useFindings(projectId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.findings(projectId ?? ""), queryFn: () => client.findings(projectId!), enabled: !!projectId });
}

export function useSecrets(projectId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.secrets(projectId ?? ""), queryFn: () => client.secrets(projectId!), enabled: !!projectId });
}

export function useAudit(scope: AuditScope = {}) {
  const client = useClient();
  return useQuery({ queryKey: keys.audit(scope), queryFn: () => client.audit(scope), refetchInterval: 20_000 });
}

export function useAlerts(projectId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.alerts(projectId ?? ""), queryFn: () => client.alerts(projectId!), enabled: !!projectId, refetchInterval: 20_000 });
}

export function useApprovals() {
  const client = useClient();
  return useQuery({ queryKey: keys.approvals, queryFn: () => client.approvals(), refetchInterval: 15_000 });
}

export function useNavigatorRuns(projectId: string | undefined) {
  const client = useClient();
  return useQuery({ queryKey: keys.navigatorRuns(projectId ?? ""), queryFn: () => client.navigatorRuns(projectId!), enabled: !!projectId, refetchInterval: 15_000 });
}

export function useNavigatorRun(runId: string | undefined) {
  const client = useClient();
  return useQuery({
    queryKey: keys.navigatorRun(runId ?? ""),
    queryFn: () => client.navigatorRun(runId!),
    enabled: !!runId,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "planning" || status === "executing" ? 1200 : false;
    },
  });
}

/* --------------------------------- writes --------------------------------- */

export function useExecuteDeploy() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation<Deployment, Error, { projectId: string; environmentId: string; message?: string; rollbackTo?: string }>({
    mutationFn: ({ projectId, environmentId, message, rollbackTo }) =>
      rollbackTo ? client.executeRollback(environmentId, rollbackTo) : client.executeDeploy(projectId, environmentId, message),
    onSuccess: () => invalidateAfterChange(qc),
  });
}

export function useCancelDeployment() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation<void, Error, string>({ mutationFn: (deploymentId) => client.cancelDeployment(deploymentId), onSuccess: () => invalidateAfterChange(qc) });
}

export function useUpdateService(projectId: string) {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ serviceId, patch }: { serviceId: string; patch: ServicePatch }) => client.updateService(projectId, serviceId, patch),
    onSuccess: () => invalidateAfterChange(qc),
  });
}

export function useCreateProject() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (input: { name: string; blueprintId?: string }) => client.createProject(input), onSuccess: () => invalidateAfterChange(qc) });
}

export function useDecideApproval() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ approvalId, decision, note }: { approvalId: string; decision: "approve" | "reject"; note?: string }) => client.decideApproval(approvalId, decision, note),
    onSuccess: () => invalidateAfterChange(qc),
  });
}

export function useAcknowledgeAlert(projectId: string) {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ eventId, note }: { eventId: string; note?: string }) => client.acknowledgeAlert(projectId, eventId, note),
    onSuccess: () => invalidateAfterChange(qc),
  });
}

export function useSetAlertRuleEnabled(projectId: string) {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ruleId, enabled }: { ruleId: string; enabled: boolean }) => client.setAlertRuleEnabled(projectId, ruleId, enabled),
    onSuccess: () => invalidateAfterChange(qc),
  });
}

export function useStartNavigatorRun() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ projectId, goal }: { projectId: string; goal: string }) => client.startNavigatorRun(projectId, goal), onSuccess: () => invalidateAfterChange(qc) });
}

export function useApproveNavigatorStep() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({ mutationFn: ({ runId, stepId }: { runId: string; stepId: string }) => client.approveNavigatorStep(runId, stepId), onSuccess: () => invalidateAfterChange(qc) });
}

export function useCancelNavigatorRun() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (runId: string) => client.cancelNavigatorRun(runId), onSuccess: () => invalidateAfterChange(qc) });
}

export function useSetAutonomy() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (level: AutonomyLevel) => client.setAutonomy(level), onSuccess: () => invalidateAfterChange(qc) });
}

export function useSelectWorkspace() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (workspaceId: string) => client.selectWorkspace(workspaceId), onSuccess: () => qc.invalidateQueries() });
}

export function useVerifyConnection() {
  const client = useClient();
  const qc = useQueryClient();
  return useMutation({ mutationFn: (connectionId: string) => client.verifyConnection(connectionId), onSuccess: () => invalidateAfterChange(qc) });
}
