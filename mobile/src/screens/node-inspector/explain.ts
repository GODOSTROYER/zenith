/**
 * The inspector's sentences. Pure: a node or a binding in, plain language out,
 * so what the sheet says about the system can be read and tested without it.
 */
import { nodeName } from "@/lib/selection";
import type { Binding, Manifest, Ownership, Resource, ResourceKind, Route, Service, ServiceSource } from "@/lib/types";

/** "api reads and writes postgres (sql)" — one binding as a sentence, subject first. */
export function bindingSentence(manifest: Manifest, binding: Binding): string {
  const from = nodeName(manifest, binding.from);
  const to = nodeName(manifest, binding.to);
  switch (binding.capability) {
    case "sql":
      return `${from} reads and writes ${to} (sql)`;
    case "cache":
      return `${from} caches data in ${to} (cache)`;
    case "blob":
      return `${from} stores files in ${to} (blob)`;
    case "queue_publish":
      return `${from} publishes work to ${to} (queue)`;
    case "queue_consume":
      return `${from} takes work from ${to} (queue)`;
    case "smtp":
      return `${from} sends mail through ${to} (smtp)`;
    case "http":
      return manifest.routes.some((route) => route.id === binding.from) ? `${from} sends public traffic to ${to} (http)` : `${from} calls ${to} (http)`;
  }
}

export function serviceSummary(service: Service): string {
  const copies = service.replicas === 1 ? "one replica" : `${service.replicas} replicas`;
  switch (service.kind) {
    case "web":
      return `Answers requests${service.port ? ` on port ${service.port}` : ""}, from ${copies} of size ${service.size}.`;
    case "worker":
      return `Runs in the background and takes no inbound traffic: ${copies} of size ${service.size}.`;
    case "cron":
      return service.schedule ? `Runs on the schedule ${service.schedule}, then exits.` : "Runs on a schedule, then exits. No schedule is set yet.";
    case "static":
      return "Prebuilt files, served as they are.";
  }
}

const RESOURCE_SUMMARY: Record<ResourceKind, string> = {
  postgres: "A Postgres database for the application's data.",
  redis: "An in-memory Redis store, usually a cache.",
  object_store: "A bucket for files and other large objects.",
  queue: "A queue that holds background work until something takes it.",
  email: "An outbound mail service, reached over SMTP.",
};

export const resourceSummary = (resource: Resource): string => RESOURCE_SUMMARY[resource.kind];

/** A route explained by where its traffic goes. */
export function routeSummary(manifest: Manifest, route: Route): string {
  const targets = manifest.bindings.filter((binding) => binding.from === route.id).map((binding) => nodeName(manifest, binding.to));
  const address = `${route.tls ? "https" : "http"}://${route.host}${route.pathPrefix}`;
  return targets.length > 0 ? `A public entry point: requests to ${address} reach ${targets.join(" and ")}.` : `A public entry point at ${address}. It is not bound to a service yet.`;
}

/** What an ownership means for this node, in the words the legend uses. */
export function ownershipExplanation(ownership: Ownership): string {
  switch (ownership) {
    case "managed":
      return "Managed: Zenith creates, updates and removes it as part of a deploy.";
    case "referenced":
      return "Referenced: it already exists in your cloud. Zenith reads it and wires bindings to it, and never changes or deletes it.";
    case "external":
      return "External: it lives outside what Zenith can reach and is recorded here so the map is complete. Zenith does not operate it.";
  }
}

/** Where a service's code comes from: an image, a repository at a ref, or a blueprint. */
export function sourceLabel(source: ServiceSource): string {
  switch (source.type) {
    case "image":
      return source.image;
    case "git":
      return `${source.repo}@${source.ref}`;
    case "blueprint":
      return `blueprint ${source.blueprint}`;
  }
}

/** A resource config value as text. */
export const configValue = (value: string | number | boolean): string => (typeof value === "boolean" ? (value ? "yes" : "no") : String(value));
