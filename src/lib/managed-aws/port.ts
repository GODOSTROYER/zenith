/**
 * What the execution worker sees of Zenith Managed AWS.
 *
 * `connection()` answers "what is this environment's connection" with a non-secret descriptor. The descriptor carries no
 * external id and no state bucket on purpose: the customer credential broker and the OpenTofu backend both refuse it, so a
 * managed environment can only be operated through `ManagedSessions`.
 */
import type { CredentialEventSink, ProviderConnection } from "@/lib/credentials/types";
import type { Sql } from "@/lib/controlplane/types";
import { claimedManagedHost, claimManagedHost, drainManagedBinding, hasLiveManagedBinding, loadManagedBinding, releaseManagedBinding } from "./bindings";
import { readManagedAwsConfig, requireManagedAwsConfig, type ManagedAwsConfigState } from "./config";
import type { ManagedScope } from "./names";
import { createManagedSessions, MANAGED_CONNECTION_PREFIX, type ManagedOperation, type ManagedSessionDeps, type OpenManagedOperation } from "./session";
import { matchManagedTarget, type ManagedAwsTarget } from "./target";

export { MANAGED_CONNECTION_PREFIX };
export const managedAwsConnectionId = (environmentId: string): string => `${MANAGED_CONNECTION_PREFIX}${environmentId}`;
export const isManagedAwsConnectionId = (id: unknown): boolean => typeof id === "string" && id.startsWith(MANAGED_CONNECTION_PREFIX);

export interface ManagedAwsPort {
  /** Throws `ManagedAwsError` unless configuration, binding and reviewed target agree. */
  match(input: { scope: ManagedScope; reviewed: unknown; phase?: "deploy" | "teardown" }): Promise<ManagedAwsTarget>;
  /** True while the environment holds a binding that is not released, whatever the flag says. */
  bound(scope: Pick<ManagedScope, "workspaceId" | "environmentId">): Promise<boolean>;
}

export function createManagedAwsPort(deps: { db: () => Promise<Sql>; config?: () => ManagedAwsConfigState }): ManagedAwsPort {
  const read = deps.config ?? (() => readManagedAwsConfig());
  return {
    async match({ scope, reviewed, phase }) {
      const state = read();
      const config = state.state === "ready" ? state : requireManagedAwsConfig({ ZENITH_MANAGED_AWS_ENABLED: state.state === "off" ? "off" : "on" });
      return matchManagedTarget({ config, scope, reviewed, binding: await loadManagedBinding(await deps.db(), scope), phase });
    },
    async bound(scope) { return hasLiveManagedBinding(await deps.db(), scope); },
  };
}

export function managedAwsConnection(target: ManagedAwsTarget): ProviderConnection {
  const { config: t, scope } = target;
  return {
    id: managedAwsConnectionId(scope.environmentId),
    workspaceId: scope.workspaceId,
    config: { provider: "aws", mode: "aws_assume_role", accountId: t.workloadAccountId, region: t.region, observeRoleArn: t.operatorRoleArn, deployRoleArn: t.operatorRoleArn },
    status: "verified",
    createdBy: "zenith-managed-aws",
    createdAt: "1970-01-01T00:00:00.000Z",
  };
}

/** Everything the execution worker uses of the managed account: the binding check, operator sessions and host claims. */
export interface ManagedAwsRuntime extends ManagedAwsPort {
  open(input: OpenManagedOperation): Promise<ManagedOperation>;
  claimHost(scope: ManagedScope, host: string): Promise<void>;
  claimedHost(scope: Pick<ManagedScope, "workspaceId" | "environmentId">): Promise<string | null>;
  /** from here on only removal is possible */
  drain(scope: ManagedScope): Promise<void>;
  /** only after a readback that found nothing */
  release(scope: ManagedScope, bindingVersion: number): Promise<void>;
}

/** Nothing is read or opened when it is composed, so an installation with the mode off only pays for the binding lookup. */
export function createManagedAwsRuntime(deps: { db: () => Promise<Sql>; config?: () => ManagedAwsConfigState; emit: CredentialEventSink } & Pick<ManagedSessionDeps, "sts" | "createSession" | "now">): ManagedAwsRuntime {
  const { db, emit, sts, createSession, now } = deps;
  const config = deps.config ?? (() => readManagedAwsConfig());
  const sessions = createManagedSessions({ config, loadBinding: async s => loadManagedBinding(await db(), s), emit, sts, createSession, now });
  return {
    ...createManagedAwsPort({ db, config }),
    open: input => sessions.open(input),
    async claimHost(scope, host) { await claimManagedHost(await db(), scope, host); },
    async claimedHost(scope) { return claimedManagedHost(await db(), scope); },
    async drain(scope) { await drainManagedBinding(await db(), scope); },
    async release(scope, version) { await releaseManagedBinding(await db(), scope, version); },
  };
}
