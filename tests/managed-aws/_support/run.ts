import { createManagedSessions, type ManagedOperation } from "@/lib/managed-aws/session";
import type { ManagedScope } from "@/lib/managed-aws/names";
import { reviewedTargetOf, type ManagedAwsBinding } from "@/lib/managed-aws/target";
import type { ManagedAwsConfigState } from "@/lib/managed-aws/config";
import type { ManagedServiceSpec } from "@/lib/managed-aws/environment";
import { deployWorkload, ensureData, ensureIdentity, ensureNetwork } from "@/lib/managed-aws/environment";
import { ensureRoute, managedHost } from "@/lib/managed-aws/ingress";
import type { FakeAccount } from "./account";
import { bindingFor, ready, REGION, WORKLOAD } from "./config";

export interface World { bindings: Map<string, ManagedAwsBinding>; config: ManagedAwsConfigState; events: unknown[]; emitFails?: boolean; now: () => Date }
export const world = (...scopes: ManagedScope[]): World => ({ bindings: new Map(scopes.map(s => [s.environmentId, bindingFor(s)])), config: ready(), events: [], now: () => new Date() });

export const grantFor = (scope: ManagedScope, cap = "deployment.deploy", over: Record<string, unknown> = {}) =>
  ({ op: "op_1", ws: scope.workspaceId, proj: scope.projectId, env: scope.environmentId, cap, exp: Math.floor(Date.now() / 1000) + 3600, ...over }) as never;

export const sessionsFor = (account: FakeAccount, w: World) => createManagedSessions({
  config: () => w.config, loadBinding: async s => w.bindings.get(s.environmentId) ?? null, sts: account.sts, createSession: account.createSession, now: w.now,
  emit: async e => { if (w.emitFails) throw new Error("audit store down"); w.events.push(e); },
});
export const open = (account: FakeAccount, w: World, scope: ManagedScope, cap = "deployment.deploy", over: Record<string, unknown> = {}): Promise<ManagedOperation> =>
  sessionsFor(account, w).open({ grant: grantFor(scope, cap, over), scope, reviewed: reviewedTargetOf(bindingFor(scope)) });

export const imageOf = (op: ManagedOperation, digit = "1") => `${WORKLOAD}.dkr.ecr.${REGION}.amazonaws.com/${op.target.names.repository}@sha256:${digit.repeat(64)}`;
export const specOf = (op: ManagedOperation, over: Partial<ManagedServiceSpec> = {}): ManagedServiceSpec => ({ image: imageOf(op), port: 8080, healthPath: "/healthz", vcpu: 0.25, memoryMb: 512, replicas: 1, environment: { NODE_ENV: "production" }, secrets: [], ...over });

export async function deployAll(op: ManagedOperation, over: Partial<ManagedServiceSpec> = {}) {
  const spec = specOf(op, over);
  await ensureIdentity(op);
  await ensureData(op);
  const network = await ensureNetwork(op, spec);
  const host = managedHost(op.target, "shop");
  const route = await ensureRoute(op, { host, targetGroupArn: network.targetGroupArn });
  const { taskDefinitionArn } = await deployWorkload(op, spec, network);
  return { spec, network, host, route, taskDefinitionArn };
}
