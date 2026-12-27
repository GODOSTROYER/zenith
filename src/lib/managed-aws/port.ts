/**
 * What the execution worker sees of Zenith Managed AWS.
 *
 * `connection()` answers "what is this environment's connection" with a non-secret descriptor. The descriptor carries no
 * external id and no state bucket on purpose: the customer credential broker and the OpenTofu backend both refuse it, so a
 * managed environment can only be operated through `ManagedSessions`.
 */
import type { ProviderConnection } from "@/lib/credentials/types";
import type { Sql } from "@/lib/controlplane/types";
import { hasLiveManagedBinding, loadManagedBinding } from "./bindings";
import { readManagedAwsConfig, requireManagedAwsConfig, type ManagedAwsConfigState } from "./config";
import type { ManagedScope } from "./names";
import { MANAGED_CONNECTION_PREFIX } from "./session";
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

declare module "@/lib/execution/ports" {
  interface ExecutionDeps {
    /** The Zenith-operated AWS workload account. Absent, or present and off, refuses every managed AWS environment. */
    managedAws?: ManagedAwsPort;
  }
}
