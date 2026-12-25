/**
 * Where a node can be reached — the mono sub-line on a node card and the
 * hostname in the inspector header.
 *
 * Reads:
 *   - `Route.host` / `Route.pathPrefix` of routes bound to the service with an
 *     `http` binding (`Binding.from = route.id`, `Binding.to = service.id`)
 *   - `Deployment.outputs` (`kind: "url" | "hostname" | "connection"`,
 *     `targetId`, `simulated`) — what the environment's provider actually
 *     reported, which is what the environment serves (sandbox invents
 *     `<service>--<env>.<baseDomain>`). Only a `url` output carries a link: the
 *     worker records one when it has proven what the address serves
 *   - `ServiceSource` for services with no address (repo path or image)
 *
 * A *private* network address (`web.atlas.internal`) has no field anywhere and
 * is not derived here: it is the `networking.privateAddress` stub's job.
 */
import type { Output, Service } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";

export interface HostView {
  /** bare host plus a non-root path prefix: `api.atlas.app`, `atlas.app/api` */
  host: string;
  /** link, only from a `url` output. Absent means nothing has shown what this address serves. */
  url?: string;
  /** where it came from: the manifest's route, or the provider's deployment output */
  source: "route" | "output";
  /** true when the provider invented it (`Output.simulated`) */
  simulated: boolean;
}

const stripScheme = (value: string) => value.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/\/$/, "");

/** Routes bound to `serviceId`, in manifest order, custom (non-managed) hosts first. */
export function routesFor(m: ManifestGraph, serviceId: string) {
  const bound = new Set(m.bindings.filter((b) => b.to === serviceId && b.capability === "http").map((b) => b.from));
  return m.routes
    .filter((r) => bound.has(r.id))
    .sort((a, b) => Number(a.managedDns) - Number(b.managedDns));
}

/**
 * The address the design shows for a service. A provider output for this
 * service, or a verified URL of one of its routes, wins; otherwise the first
 * bound route, custom domains before Zenith-managed ones. `null` when neither
 * exists — a worker, or a service nothing routes to.
 */
export function primaryHost(
  manifest: ManifestGraph,
  serviceId: string,
  outputs?: readonly Output[]
): HostView | null {
  const out = outputs?.find((o) => o.targetId === serviceId && (o.kind === "url" || o.kind === "hostname"));
  if (out) {
    const host = stripScheme(out.value);
    return { host, ...(out.kind === "url" ? { url: out.value } : {}), source: "output", simulated: out.simulated === true };
  }
  const addresses = routesFor(manifest, serviceId).map((r) => `${r.host}${r.pathPrefix && r.pathPrefix !== "/" ? r.pathPrefix : ""}`);
  for (const host of addresses) {
    // The worker verifies hostnames, so its output names the DNS record, not the service. The whole address must match.
    const verified = outputs?.find((o) => o.kind === "url" && o.value.replace(/\/$/, "").toLowerCase() === `https://${host}`.toLowerCase());
    if (verified) return { host, url: verified.value, source: "output", simulated: verified.simulated === true };
  }
  return addresses.length > 0 ? { host: addresses[0], source: "route", simulated: false } : null;
}

/** What a service is built from, for cards with no address: repo path, repo, image or blueprint. Reads `Service.source`. */
export function sourceLabel(service: Pick<Service, "source">): string {
  const s = service.source;
  switch (s.type) {
    case "git":
      return s.contextDir ? s.contextDir.replace(/^\.?\//, "") : s.repo;
    case "image":
      return s.image;
    case "blueprint":
      return `blueprint ${s.blueprint}`;
  }
}

/**
 * The card sub-line for any node: a service's host, else its source; a
 * resource's `connection` output host (only after a deploy; credentials and
 * scheme stripped), else nothing.
 */
export function nodeAddress(
  manifest: ManifestGraph,
  nodeId: string,
  outputs?: readonly Output[]
): { text: string; kind: "host" | "source" | "connection"; simulated: boolean } | null {
  const service = manifest.services.find((s) => s.id === nodeId);
  if (service) {
    const host = primaryHost(manifest, nodeId, outputs);
    if (host) return { text: host.host, kind: "host", simulated: host.simulated };
    return { text: sourceLabel(service), kind: "source", simulated: false };
  }
  const conn = outputs?.find((o) => o.targetId === nodeId && o.kind === "connection");
  if (!conn) return null;
  const text = stripScheme(conn.value).replace(/^[^@/]*@/, "");
  return { text, kind: "connection", simulated: conn.simulated === true };
}
