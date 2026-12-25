/** What the signal routes share: who asks, for which already-scoped environment, and what to call its provider. */
import { q } from "@/lib/db/store";
import type { Actor, AnyManifest, CloudConnection, Deployment, Environment } from "@/lib/domain/types";
import { getProvider, providerRegistry } from "@/lib/providers/types";
import type { BuildLogRequest } from "./build-logs";
import type { LiveRequest } from "./live";

export const providerName = (id: CloudConnection["provider"]): string => providerRegistry().has(id) ? getProvider(id).displayName : id;

const principalOf = (actor: Actor): LiveRequest["principal"] =>
  ({ kind: actor.type === "navigator" ? "navigator" : actor.type === "system" ? "system" : "user", id: actor.id, name: actor.name });

/** Nothing when no provider build can exist: only a deployment that ran as a workflow has an operation. */
export function buildLogScope(workspaceId: string, actor: Actor, deployment: Deployment): BuildLogRequest | undefined {
  const environment = deployment.operationId ? q.environment(deployment.environmentId) : undefined;
  if (!environment || environment.projectId !== deployment.projectId) return;
  return { workspaceId, principal: principalOf(actor), environment: { id: environment.id, projectId: environment.projectId, connectionId: environment.connectionId },
    deployment: { id: deployment.id, operationId: deployment.operationId, endedAt: deployment.endedAt } };
}

export function liveRequest(input: { workspaceId: string; actor: Actor; environment: Environment; revisionId: string; manifest: AnyManifest }): LiveRequest {
  const { actor, environment: e } = input;
  return {
    workspaceId: input.workspaceId,
    principal: principalOf(actor),
    environment: { id: e.id, projectId: e.projectId, name: e.name, class: e.class, region: e.region, baseDomain: e.baseDomain, connectionId: e.connectionId },
    revisionId: input.revisionId,
    manifest: input.manifest,
  };
}
