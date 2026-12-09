import type { Href } from "expo-router";

import { titleCase } from "@/lib/format";
import { routes } from "@/lib/routes";
import { sortEnvironments } from "@/lib/selection";
import type { Bootstrap, EnvironmentClass, ProviderAvailability, ResourceKind, ServiceKind } from "@/lib/types";
import { manifestCounts } from "@/screens/projects/describe-project";

export type SearchGroup = "projects" | "environments" | "services" | "resources" | "connections";

/** Groups in the order they are listed. */
export const GROUPS: { id: SearchGroup; title: string }[] = [
  { id: "projects", title: "Projects" },
  { id: "environments", title: "Environments" },
  { id: "services", title: "Services" },
  { id: "resources", title: "Resources" },
  { id: "connections", title: "Connections" },
];

export type SearchGlyph =
  | { type: "project" }
  | { type: "environment"; envClass: EnvironmentClass }
  | { type: "node"; kind: ServiceKind | ResourceKind }
  | { type: "connection"; availability: ProviderAvailability | undefined };

export interface SearchEntry {
  key: string;
  group: SearchGroup;
  /** the thing's own name */
  name: string;
  /** where it lives, as shown under the name */
  where: string;
  glyph: SearchGlyph;
  href: Href;
  /** lowercased name, matched first */
  nameKey: string;
  /** lowercased words around it (kind, project, region) that also match */
  contextKey: string;
}

const SERVICE_KIND: Record<ServiceKind, string> = { web: "Web service", worker: "Worker", cron: "Cron job", static: "Static site" };
const RESOURCE_KIND: Record<ResourceKind, string> = { postgres: "Postgres", redis: "Redis", object_store: "Object store", queue: "Queue", email: "Email" };

/** Everything the bootstrap payload can be searched for. Built from data already on the phone; nothing is fetched. */
export function buildIndex(boot: Bootstrap): SearchEntry[] {
  const entries: SearchEntry[] = [];
  const add = (entry: Omit<SearchEntry, "nameKey" | "contextKey">, context: string) => entries.push({ ...entry, nameKey: entry.name.toLowerCase(), contextKey: context.toLowerCase() });
  const projectName = new Map(boot.projects.map((project) => [project.id, project.name]));

  for (const project of boot.projects) {
    add({ key: `project:${project.id}`, group: "projects", name: project.name, where: manifestCounts(project.workingManifest), glyph: { type: "project" }, href: routes.project(project.id) }, project.slug);

    for (const service of project.workingManifest.services) {
      const kind = SERVICE_KIND[service.kind];
      add(
        { key: `node:${project.id}:${service.id}`, group: "services", name: service.name, where: `${kind} in ${project.name}`, glyph: { type: "node", kind: service.kind }, href: routes.node(project.id, service.id) },
        `${kind} ${service.kind} ${project.name}`,
      );
    }
    for (const resource of project.workingManifest.resources) {
      const kind = RESOURCE_KIND[resource.kind];
      add(
        { key: `node:${project.id}:${resource.id}`, group: "resources", name: resource.name, where: `${kind} in ${project.name}`, glyph: { type: "node", kind: resource.kind }, href: routes.node(project.id, resource.id) },
        `${kind} ${resource.kind} ${project.name}`,
      );
    }
  }

  for (const environment of sortEnvironments(boot.environments)) {
    const project = projectName.get(environment.projectId);
    // An environment of a project this payload does not carry has nowhere to open.
    if (!project) continue;
    const className = titleCase(environment.class);
    add(
      {
        key: `environment:${environment.id}`,
        group: "environments",
        name: environment.name,
        // Say the class only when the name does not already.
        where: [project, environment.name.toLowerCase() === environment.class ? undefined : className, environment.region].filter(Boolean).join(" · "),
        glyph: { type: "environment", envClass: environment.class },
        href: routes.project(environment.projectId),
      },
      `${project} ${environment.class} ${environment.region}`,
    );
  }

  for (const connection of boot.connections) {
    const provider = boot.providers.find((candidate) => candidate.id === connection.provider);
    const providerName = provider?.displayName ?? titleCase(connection.provider);
    add(
      {
        key: `connection:${connection.id}`,
        group: "connections",
        name: connection.label,
        where: `${providerName} · ${connection.region}`,
        glyph: { type: "connection", availability: provider?.availability },
        href: routes.connection(connection.id),
      },
      `${providerName} ${connection.provider} ${connection.region}`,
    );
  }

  return entries;
}

/** Lower is better: the name is the query, starts with it, contains it, or only the context matched. */
function rank(entry: SearchEntry, tokens: string[], whole: string): number {
  if (entry.nameKey === whole) return 0;
  if (entry.nameKey.startsWith(tokens[0]!)) return 1;
  if (tokens.some((token) => entry.nameKey.includes(token))) return 2;
  return 3;
}

export interface SearchSection {
  id: SearchGroup;
  title: string;
  entries: SearchEntry[];
}

/**
 * Matches for a query, grouped by type. Every word of the query must appear in
 * the name or in what surrounds it, so "atlas api" finds the api service of
 * atlas and "postgres" finds every Postgres whatever it is called.
 */
export function searchIndex(index: SearchEntry[], query: string): SearchSection[] {
  const whole = query.trim().toLowerCase();
  const tokens = whole.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];

  const hits = index
    .filter((entry) => tokens.every((token) => entry.nameKey.includes(token) || entry.contextKey.includes(token)))
    .map((entry) => ({ entry, rank: rank(entry, tokens, whole) }))
    // Array.prototype.sort is stable: equal ranks keep the payload's order.
    .sort((a, b) => a.rank - b.rank);

  return GROUPS.map((group) => ({ ...group, entries: hits.filter((hit) => hit.entry.group === group.id).map((hit) => hit.entry) })).filter((section) => section.entries.length > 0);
}
