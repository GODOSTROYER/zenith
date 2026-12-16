/**
 * What a manifest node *is*, in the design's words: a role label ("Website",
 * "API service", "Database") and the mark drawn beside it.
 *
 * Reads only real fields:
 *   - `Service.kind` (web | worker | cron | static)
 *   - `Service.source` — the image reference when `type: "image"`; git and
 *     blueprint sources carry no runtime, so they never name a technology
 *   - the manifest's `routes` + `bindings` (route → service, capability `http`)
 *     to tell a public web service from a private one
 *   - `Resource.kind` (postgres | redis | object_store | queue | email)
 *
 * The manifest has no runtime or framework field, so a brand mark for a
 * service is only claimed when the image name says it outright (`node:20`,
 * `python:3.12-slim`, `postgres:16`…). Everything else falls back to the
 * generic mark for its kind — never a guessed logo.
 */
import type { Resource, Service } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";
import type { ServiceMarkKind } from "./mark-kinds";

export interface ServiceKindView {
  /** role label as the design writes it: "Website", "API service", "Database"… */
  label: string;
  /** the mark to draw */
  mark: ServiceMarkKind;
  /** the technology, when a real field names it ("Node.js", "PostgreSQL"); null otherwise */
  technology: string | null;
}

type ImageRule = { test: RegExp; mark: ServiceMarkKind; technology: string };

/**
 * Matched against the image's repository name only (registry and tag stripped),
 * as whole words — so `ghcr.io/kepler/atlas-web:1.4.2` matches nothing, and
 * `library/node:20-alpine` or `bitnami/redis` match exactly one rule.
 */
const IMAGE_RULES: ImageRule[] = [
  // vendor namespace first: `supabase/postgres` is Supabase, not plain PostgreSQL
  { test: /(^|\/)supabase\//, mark: "supabase", technology: "Supabase" },
  { test: /(^|[-_/])next(js)?($|[-_/])/, mark: "nextjs", technology: "Next.js" },
  { test: /(^|[-_/])node(js)?($|[-_/])/, mark: "nodejs", technology: "Node.js" },
  { test: /(^|[-_/])python($|[-_/\d])/, mark: "python", technology: "Python" },
  { test: /(^|[-_/])(postgres|postgresql)($|[-_/])/, mark: "postgres", technology: "PostgreSQL" },
  { test: /(^|[-_/])redis($|[-_/])/, mark: "redis", technology: "Redis" },
  { test: /(^|[-_/])mongo(db)?($|[-_/])/, mark: "mongodb", technology: "MongoDB" },
  { test: /(^|[-_/])(mysql|mariadb)($|[-_/])/, mark: "mysql", technology: "MySQL" },
];

/** `ghcr.io/org/name:tag@sha256:…` → `org/name`. Lower-cased. */
export function imageRepository(image: string): string {
  let ref = image.trim().toLowerCase().split("@")[0];
  const lastSlash = ref.lastIndexOf("/");
  const colon = ref.lastIndexOf(":");
  if (colon > lastSlash) ref = ref.slice(0, colon);
  const parts = ref.split("/");
  // A first segment with a dot or a port is a registry host, not part of the name.
  if (parts.length > 1 && /[.:]|^localhost$/.test(parts[0])) parts.shift();
  return parts.join("/");
}

/** The technology an image reference names, or null. Reads `Service.source.image`. */
export function technologyFromImage(image: string): { mark: ServiceMarkKind; technology: string } | null {
  const repo = imageRepository(image);
  for (const rule of IMAGE_RULES) if (rule.test.test(repo)) return { mark: rule.mark, technology: rule.technology };
  return null;
}

const RESOURCE_KIND: Record<Resource["kind"], ServiceKindView> = {
  postgres: { label: "Database", mark: "postgres", technology: "PostgreSQL" },
  redis: { label: "Cache", mark: "redis", technology: "Redis" },
  object_store: { label: "Object storage", mark: "object-storage", technology: null },
  queue: { label: "Queue", mark: "queue", technology: null },
  email: { label: "Email", mark: "email", technology: null },
};

const isService = (node: Service | Resource): node is Service => "source" in node;

/** Route ids bound to `serviceId` with an `http` binding (route → service). */
function publicRoutes(m: ManifestGraph, serviceId: string) {
  const routeIds = new Set(m.routes.map((r) => r.id));
  return m.bindings
    .filter((b) => b.to === serviceId && b.capability === "http" && routeIds.has(b.from))
    .map((b) => m.routes.find((r) => r.id === b.from)!);
}

/**
 * Role + mark for one service or resource.
 *
 * Web services: with a public route whose host starts with `api.` or whose
 * path prefix starts with `/api` → "API service"; with any other public route
 * → "Website"; with no public route → "Private API". Without `manifest` the
 * route check cannot run and a web service reads "Web service".
 */
export function serviceKind(node: Service | Resource, manifest?: ManifestGraph): ServiceKindView {
  if (!isService(node)) return RESOURCE_KIND[node.kind] ?? { label: "Resource", mark: "unknown", technology: null };

  const tech = node.source.type === "image" ? technologyFromImage(node.source.image) : null;
  const withTech = (label: string, fallback: ServiceMarkKind): ServiceKindView => ({
    label,
    mark: tech?.mark ?? fallback,
    technology: tech?.technology ?? null,
  });

  switch (node.kind) {
    case "static":
      return withTech("Static site", "static");
    case "worker":
      return withTech("Background jobs", "worker");
    case "cron":
      return withTech("Scheduled job", "cron");
    case "web": {
      if (!manifest) return withTech("Web service", "web");
      const routes = publicRoutes(manifest, node.id);
      if (routes.length === 0) return withTech("Private API", "api");
      const api = routes.some((r) => /^api[.-]/i.test(r.host) || /^\/api(\/|$)/i.test(r.pathPrefix ?? "/"));
      return api ? withTech("API service", "api") : withTech("Website", "web");
    }
    default:
      return { label: "Service", mark: "unknown", technology: null };
  }
}

/** `serviceKind` by id. Unknown ids (routes, V2 native/function nodes) → the `unknown` mark. */
export function serviceKindOf(manifest: ManifestGraph, nodeId: string): ServiceKindView {
  const node = manifest.services.find((s) => s.id === nodeId) ?? manifest.resources.find((r) => r.id === nodeId);
  return node ? serviceKind(node, manifest) : { label: "Unknown", mark: "unknown", technology: null };
}
