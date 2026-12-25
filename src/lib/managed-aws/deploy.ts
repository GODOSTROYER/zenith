/**
 * One managed deployment, in the only order that is safe: identity and storage, network, host claim, route, workload,
 * then the serving state read back from AWS. Every part can be repeated for the same operation.
 *
 * It ends with what AWS reports, not with success: callers continue to the independent HTTPS check only on `serving`.
 */
import { deployWorkload, ensureData, ensureIdentity, ensureNetwork, assertServiceSpec, waitServing, type ManagedServiceSpec, type ManagedServingState } from "./environment";
import { ensureRoute, managedHost } from "./ingress";
import type { ManagedOperation } from "./session";

/** Before a build: the repository, log groups and execution roles that the build and its publisher need. */
export async function prepareManagedEnvironment(op: ManagedOperation): Promise<void> {
  await ensureIdentity(op);
  await ensureData(op);
}

export interface ManagedDeployment extends ManagedServingState { host: string; taskDefinitionArn: string }

export async function deployManagedEnvironment(op: ManagedOperation, input: {
  spec: ManagedServiceSpec;
  /** cosmetic part of the host name */
  slug: string;
  /** `claimManagedHost` on the platform database; it must refuse before any rule is written */
  claimHost: (host: string) => Promise<void>;
  timeoutMs: number; pollMs?: number; signal?: AbortSignal;
}): Promise<ManagedDeployment> {
  assertServiceSpec(op.target, input.spec);
  await prepareManagedEnvironment(op);
  const network = await ensureNetwork(op, input.spec);
  const host = managedHost(op.target, input.slug);
  await input.claimHost(host);
  // The rule comes first: ECS accepts only a target group that a load balancer already uses. Until tasks are healthy the
  // host answers with the load balancer's own error.
  await ensureRoute(op, { host, targetGroupArn: network.targetGroupArn });
  const { taskDefinitionArn } = await deployWorkload(op, input.spec, network);
  const state = await waitServing(op, { image: input.spec.image, taskDefinitionArn }, { timeoutMs: input.timeoutMs, pollMs: input.pollMs, signal: input.signal });
  return { ...state, host, taskDefinitionArn };
}
