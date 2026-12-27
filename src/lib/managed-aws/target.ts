/**
 * The binding check in front of every managed AWS operation.
 *
 * Three independently loaded facts must agree: the operator's configuration, the stored binding of this environment, and
 * the target recorded when the person reviewed the deployment. Any missing or different value refuses. There is no
 * fallback to a customer connection, to Kubernetes, or to a newer binding.
 */
import { validateAwsBetaTarget, type AwsBetaTarget } from "@/lib/beta/aws-target";
import type { ManagedAwsConfigState } from "./config";
import { ManagedAwsError } from "./errors";
import { managedKey, managedNames, managedTags, type ManagedNames, type ManagedScope } from "./names";

export type ManagedAwsReviewedTarget = Extract<AwsBetaTarget, { kind: "zenith-managed" }>;
type ReadyConfig = Extract<ManagedAwsConfigState, { state: "ready" }>;

export interface ManagedAwsBinding extends ManagedScope {
  managedTargetId: string;
  accountId: string;
  region: string;
  bindingVersion: number;
  /** digest of the operator configuration this binding was made against */
  targetDigest: string;
  resourceKey: string;
  state: "active" | "draining" | "released";
}

export interface ManagedAwsTarget {
  readonly scope: Readonly<ManagedScope>;
  readonly config: ReadyConfig["target"];
  readonly configDigest: string;
  readonly bindingVersion: number;
  readonly names: ManagedNames;
  readonly tags: Readonly<Record<string, string>>;
}

export function reviewedTargetOf(binding: ManagedAwsBinding): ManagedAwsReviewedTarget {
  return {
    kind: "zenith-managed",
    workspaceId: binding.workspaceId,
    projectId: binding.projectId,
    environmentId: binding.environmentId,
    accountId: binding.accountId,
    region: binding.region as ManagedAwsReviewedTarget["region"],
    managedTargetId: binding.managedTargetId,
    bindingVersion: binding.bindingVersion,
  };
}

const refuse = (why: string): never => { throw new ManagedAwsError("binding_refused", `The managed AWS target of this environment was refused: ${why}.`); };

/**
 * `phase: "teardown"` additionally accepts a draining binding, so an environment that may no longer deploy can still be
 * removed. Nothing accepts a released one.
 */
export function matchManagedTarget(input: {
  config: ReadyConfig;
  scope: ManagedScope;
  reviewed: unknown;
  binding: ManagedAwsBinding | null | undefined;
  phase?: "deploy" | "teardown";
}): ManagedAwsTarget {
  const { config, scope, binding } = input;
  const t = config.target;
  if (!binding) return refuse("binding_unavailable");
  const live = binding.state === "active" || (input.phase === "teardown" && binding.state === "draining");
  const match = validateAwsBetaTarget({
    policy: { region: t.region, controlPlaneAccountId: t.controlPlaneAccountId, managedWorkloadAccountId: t.workloadAccountId, managedTargetId: t.managedTargetId },
    scope: { workspaceId: scope.workspaceId, projectId: scope.projectId, environmentId: scope.environmentId },
    reviewed: input.reviewed,
    binding: live ? { state: "active", target: reviewedTargetOf(binding) } : undefined,
  });
  if (!match.ok) return refuse(match.reason);
  if (match.target.kind !== "zenith-managed") return refuse("binding_mismatch");
  if (binding.targetDigest !== config.digest) return refuse("operator_configuration_changed");
  const key = managedKey(t.managedTargetId, scope);
  if (binding.resourceKey !== key) return refuse("resource_key_mismatch");
  return Object.freeze({
    scope: Object.freeze({ workspaceId: scope.workspaceId, projectId: scope.projectId, environmentId: scope.environmentId }),
    config: t,
    configDigest: config.digest,
    bindingVersion: binding.bindingVersion,
    names: managedNames(key),
    tags: Object.freeze(managedTags(t.managedTargetId, scope)),
  });
}
