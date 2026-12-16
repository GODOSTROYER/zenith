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
 *     `<service>--<env>.<baseDomain>`)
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
  /** full URL when known (outputs carry one; a route implies https when `tls`) */
  url: string;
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
 * service wins (it is what this environment serves); otherwise the first bound
 * route, custom domains before Zenith-managed ones. `null` when neither exists
 * — a worker, or a service nothing routes to.
 */
export function primaryHost(
  manifest: ManifestGraph,
  serviceId: string,
  outputs?: readonly Output[]
): HostView | null {
  const out = outputs?.find((o) => o.targetId === serviceId && (o.kind === "url" || o.kind === "hostname"));
  if (out) {
    const host = stripScheme(out.value);
    return { host, url: out.kind === "url" ? out.value : `https://${host}`, source: "output", simulated: out.simulated === true };
  }
  const route = routesFor(manifest, serviceId)[0];
  if (!route) return null;
  const path = route.pathPrefix && route.pathPrefix !== "/" ? route.pathPrefix : "";
  return {
    host: `${route.host}${path}`,
    url: `${route.tls === false ? "http" : "https"}://${route.host}${path}`,
    source: "route",
    simulated: false,
  };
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
