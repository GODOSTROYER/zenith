import { plural } from "@/lib/format";
import type { Binding, Manifest, Ownership, Resource, ResourceKind, Route, Service, ServiceKind } from "@/lib/types";

const SERVICE_KIND: Record<ServiceKind, string> = { web: "Web service", worker: "Worker", cron: "Cron job", static: "Static site" };
const RESOURCE_KIND: Record<ResourceKind, string> = { postgres: "Postgres", redis: "Redis", object_store: "Object store", queue: "Queue", email: "Email" };
const OWNERSHIP: Record<Ownership, string> = { managed: "managed by Zenith", referenced: "referenced, read-only", external: "external, documented only" };

/** "3 services, 2 resources, 1 route and 4 bindings." */
export function manifestSentence(manifest: Manifest): string {
  const parts = [plural(manifest.services.length, "service"), plural(manifest.resources.length, "resource"), plural(manifest.routes.length, "route"), plural(manifest.bindings.length, "binding")];
  return `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}.`;
}

export const isEmptyManifest = (manifest: Manifest) => manifest.services.length + manifest.resources.length + manifest.routes.length + manifest.bindings.length === 0;

/** "Web service · port 8080" — what the service is and how it is reached or scheduled. */
export function serviceLine(service: Service): string {
  const parts = [SERVICE_KIND[service.kind]];
  if (service.schedule) parts.push(service.schedule);
  else if (service.port) parts.push(`port ${service.port}`);
  if (service.ownership !== "managed") parts.push(OWNERSHIP[service.ownership]);
  return parts.join(" · ");
}

/** "small × 2" */
export const serviceFigure = (service: Service) => `${service.size} × ${service.replicas}`;

export const resourceLine = (resource: Resource) => `${RESOURCE_KIND[resource.kind]} · ${OWNERSHIP[resource.ownership]}`;

/** Size is only a fact about resources Zenith runs. */
export const resourceFigure = (resource: Resource) => (resource.ownership === "managed" ? resource.size : undefined);

export const routeTitle = (route: Route) => `${route.host}${route.pathPrefix && route.pathPrefix !== "/" ? route.pathPrefix : ""}`;

export const routeLine = (route: Route) => `${route.tls ? "TLS" : "No TLS"} · ${route.managedDns ? "DNS managed by Zenith" : "DNS managed by you"}`;

/** Bindings name nodes by id; the ledger reads better with their names. */
export function nodeNames(manifest: Manifest): Record<string, string> {
  const names: Record<string, string> = {};
  for (const service of manifest.services) names[service.id] = service.name;
  for (const resource of manifest.resources) names[resource.id] = resource.name;
  for (const route of manifest.routes) names[route.id] = route.host;
  return names;
}

export const capabilityLabel = (binding: Binding) => binding.capability.replace(/_/g, " ");
