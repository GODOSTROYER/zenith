/**
 * Bridge I/O ports. Production imports heavyweight clients only when called.
 * The browser guard is structural: RequestState has no header/origin proof.
 * It refuses integrations, Navigator and calls outside route(), including MCP
 * bearer requests. A verified browser marker in ActionContext remains an
 * integration follow-up; this does not claim live session re-verification.
 */
import type { ActionContext } from "@/lib/actions/core";
import type { DeploymentReservation } from "@/lib/beta/profile";
import type { Broker } from "@/lib/capabilities/platform";
import type { BrowserSessionProof } from "@/lib/capabilities/types";
import type { Sql } from "@/lib/controlplane/types";
import type { AwsDeployReadiness } from "@/lib/connections/aws-readiness";
import type { AwsReleaseCheck, AwsReleaseScope } from "@/lib/connections/aws-release-binding";
import type { readRollbackAdmission, RollbackAdmission } from "@/lib/server/rollback-baseline";
import type { ConnectionResolver, ProviderConnection } from "@/lib/credentials/types";
import type { DeployWorkflowInput } from "@/lib/workflows/types";
import type { DestroyWorkflowInput } from "@/lib/workflows/definitions/destroy";
import { executionPlaneReadiness, type ExecutionReadiness } from "@/lib/bridge/readiness";

export interface WorkflowGateway {
  /** `reservation` proves the durable reservation of a reviewed deployment; the private beta starts nothing without it. */
  startDeploy(input: DeployWorkflowInput, reservation?: DeploymentReservation): Promise<unknown>;
  startDestroy?(input: DestroyWorkflowInput): Promise<unknown>;
  /** `workspaceId` selects the durable intent path; without it only the legacy direct signal is possible. */
  signalApproval(operationId: string, workspaceId?: string): Promise<{ delivered: true } | { delivered: false; reason: "not_found" | "pending" }>;
  cancelOperation(operationId: string, workspaceId?: string): Promise<{ delivered: true } | { delivered: false; reason: "not_found" | "pending" }>;
}

export interface BridgeDeps {
  broker(): Promise<Broker>;
  workflows: WorkflowGateway;
  readiness(provider: string): Promise<ExecutionReadiness>;
  platformConnection(workspaceId: string, id: string): Promise<Pick<ProviderConnection, "status"> | null>;
  /** May this AWS connection deploy now? Decided from its stored checks; unknown, expired or changed means no. */
  awsReadiness(input: { workspaceId: string; connectionId: string; environmentId: string }): Promise<AwsDeployReadiness>;
  /** The exact AWS target a release is reviewed for, and whether it is still that one right before the start. */
  releaseTarget: {
    review(scope: AwsReleaseScope): Promise<AwsReleaseCheck>;
    recheck(scope: AwsReleaseScope, stored: unknown): Promise<AwsReleaseCheck>;
  };
  /** The recorded half of the rollback decision: is there a release of that revision to restore? */
  rollbackAdmission(input: Parameters<typeof readRollbackAdmission>[1]): Promise<RollbackAdmission>;
  browserSession(ctx: ActionContext): Promise<BrowserSessionProof | undefined>;
  teardownSession(ctx: ActionContext): Promise<BrowserSessionProof | undefined>;
  connectionSql(): Promise<Sql>;
  credentialBroker(resolveConnection: ConnectionResolver): Promise<{
    verifyConnection(id: string, opts: { workspaceId: string; role?: "observe" | "deploy" }): Promise<{ ok: boolean; detail: string; accountId?: string }>;
  }>;
  /**
   * Observe-only verification for GCP, Azure, OCI and Kubernetes connections
   * (PROD-LIFE-01). `candidate` presents a staged rotation config under the live
   * connection's id; the stored row is not changed.
   */
  providerBroker(sql: Sql, candidate?: { workspaceId: string; connectionId: string; config: ProviderConnection["config"] }): Promise<{
    verifyConnection(id: string, opts: { workspaceId: string }): Promise<{ ok: boolean; detail: string }>;
  }>;
}

const defaults: BridgeDeps = {
  broker: async () => (await import("@/lib/capabilities/platform")).platformBroker(),
  workflows: {
    startDeploy: async (input, reservation) => (await import("./workflow-start")).startDeploymentWorkflow(input, reservation),
    startDestroy: async (input) => (await import("./workflow-start")).startDestroyWorkflow(input),
    // Durable first: the intent commits before any Temporal call, so a crash or outage cannot lose the request.
    signalApproval: async (id, workspaceId) => {
      if (!workspaceId) return (await import("@/lib/workflows/client")).signalApproval(id);
      const [{ signalDurably, approvalSignalKey }, { platformDb }] = await Promise.all([import("@/lib/controlplane/outbox/signal"), import("@/lib/controlplane/db")]);
      // No platform store (legacy local mode) means no durable path; the direct signal is then the only one.
      const sql = await platformDb().catch(() => undefined);
      if (!sql) return (await import("@/lib/workflows/client")).signalApproval(id);
      return signalDurably({ workspaceId, operationId: id, signal: "approvalRecorded", key: await approvalSignalKey(sql, workspaceId, id) }, { sql });
    },
    cancelOperation: async (id, workspaceId) => {
      if (!workspaceId) return (await import("@/lib/workflows/client")).cancelOperation(id);
      const [{ signalDurably }, { platformDb }] = await Promise.all([import("@/lib/controlplane/outbox/signal"), import("@/lib/controlplane/db")]);
      const sql = await platformDb().catch(() => undefined);
      if (!sql) return (await import("@/lib/workflows/client")).cancelOperation(id);
      return signalDurably({ workspaceId, operationId: id, signal: "cancel", key: `cancel:${id}` }, { sql });
    },
  },
  readiness: executionPlaneReadiness,
  teardownSession: async (ctx) => (await import("./teardown-session")).teardownBrowserSession(ctx),
  platformConnection: async (workspaceId, id) => {
    const { platformDb, repos } = await import("@/lib/controlplane/db");
    return repos.connections.get(await platformDb(), workspaceId, id);
  },
  awsReadiness: async (input) => (await import("@/lib/connections/aws-readiness")).loadAwsDeployReadiness(await bridgeDeps().connectionSql(), input),
  releaseTarget: {
    review: async (scope) => (await import("@/lib/connections/aws-release-binding")).reviewAwsRelease(await bridgeDeps().connectionSql(), scope),
    recheck: async (scope, stored) => (await import("@/lib/connections/aws-release-binding")).recheckAwsRelease(await bridgeDeps().connectionSql(), scope, stored),
  },
  rollbackAdmission: async (input) => (await import("@/lib/server/rollback-baseline")).readRollbackAdmission(await bridgeDeps().connectionSql(), input),
  browserSession: async (ctx) => {
    if (ctx.actor.type !== "user" || ctx.integration) return undefined;
    const [{ currentRequest }, { isSupabaseConfigured }, { hostedMode }] = await Promise.all([
      import("@/lib/server/request"), import("@/lib/supabase/env"), import("@/lib/hosted/config"),
    ]);
    const state = currentRequest();
    if (!state) return undefined;
    const verified = isSupabaseConfigured()
      ? state.user?.id === ctx.actor.id && state.member?.id === ctx.actor.id && state.member.workspaceId === ctx.workspaceId
      : !hostedMode() && ctx.actor.id === "local";
    return verified ? { method: "browser_session", subject: ctx.actor.id, verifiedAtMs: Date.now() } : undefined;
  },
  connectionSql: async () => (await import("@/lib/controlplane/db")).platformDb(),
  credentialBroker: async (resolveConnection) => {
    const { AwsCredentialBroker } = await import("@/lib/credentials/aws/broker");
    return new AwsCredentialBroker({ resolveConnection });
  },
  providerBroker: async (sql, candidate) => {
    const { platformCredentialBroker } = await import("@/lib/platform/credentials");
    return platformCredentialBroker(sql, candidate ? { verifyCandidate: candidate } : {});
  },
};

type G = typeof globalThis & { __zenithBridgeDeps?: Partial<BridgeDeps> };
export const bridgeDeps = (): BridgeDeps => ({ ...defaults, ...(globalThis as G).__zenithBridgeDeps });
export function setBridgeDepsForTests(deps: Partial<BridgeDeps> | null): void {
  (globalThis as G).__zenithBridgeDeps = deps ?? undefined;
}
