import type { Bootstrap, Deployment, Environment, Manifest, Resource, Route, Service } from "@/lib/types";

/** The environment a project screen should show: the requested one, else production, else the first. */
export function pickEnvironment(environments: Environment[], preferredId?: string | null): Environment | undefined {
  return environments.find((e) => e.id === preferredId) ?? environments.find((e) => e.class === "production") ?? environments[0];
}

/** Sandbox → staging → production, the order environments are always listed in. */
export function sortEnvironments(environments: Environment[]): Environment[] {
  const order = { sandbox: 0, staging: 1, production: 2 } as const;
  return [...environments].sort((a, b) => order[a.class] - order[b.class]);
}

export const environmentsOf = (boot: Bootstrap | undefined, projectId: string) => sortEnvironments((boot?.environments ?? []).filter((e) => e.projectId === projectId));

/** Latest deployment for an environment, from the bootstrap payload. */
export const latestDeployment = (boot: Bootstrap | undefined, environmentId: string): Deployment | undefined => boot?.deployments.find((d) => d.environmentId === environmentId);

export type ManifestNode = ({ nodeType: "service" } & Service) | ({ nodeType: "resource" } & Resource) | ({ nodeType: "route" } & Route);

/** Find a service, resource or route of a manifest by id. */
export function findNode(manifest: Manifest | undefined, nodeId: string): ManifestNode | undefined {
  if (!manifest) return undefined;
  const service = manifest.services.find((s) => s.id === nodeId);
  if (service) return { nodeType: "service", ...service };
  const resource = manifest.resources.find((r) => r.id === nodeId);
  if (resource) return { nodeType: "resource", ...resource };
  const route = manifest.routes.find((r) => r.id === nodeId);
  if (route) return { nodeType: "route", ...route };
  return undefined;
}

/** Display name for any node id of a manifest (routes are named by host). */
export function nodeName(manifest: Manifest | undefined, nodeId: string): string {
  const node = findNode(manifest, nodeId);
  if (!node) return nodeId;
  return node.nodeType === "route" ? node.host : node.name;
}
