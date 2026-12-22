/**
 * A node’s configured or provider-reported address — the mono sub-line on a node card and the
 * hostname in the inspector header.
 *
 * Reads:
 *   - `Route.host` / `Route.pathPrefix` of routes bound to the service with an
 *     `http` binding (`Binding.from = route.id`, `Binding.to = service.id`)
 *   - `Deployment.outputs` (`kind: "url" | "hostname" | "connection"`,
 *     `targetId`, `simulated`) — what the environment's provider actually
 *     reported, NOT evidence of what this revision serves (sandbox invents
 *     `<service>--<env>.<baseDomain>`)
 *   - `ServiceSource` for services with no address (repo path or image)
 *
 * A *private* network address (`web.atlas.internal`) has no field anywhere and
 * is not derived here: it is the `networking.privateAddress` stub's job.
 */
import type { Output, Service } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";
import { reportedHost, type AddressState } from "./serving-address";

export interface HostView {
  /** reported origin only; a configured route may also show its declared path prefix */
  host: string;
  /** Display only; the snapshot carries no trusted public serving receipt. No href is exposed. */
  state: AddressState;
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
 * Display a service output or bound route without promising it resolves.
 * A rehearsal route or address is never a published website.
 */
export function primaryHost(
  manifest: ManifestGraph,
  serviceId: string,
  outputs?: readonly Output[],
  rehearsal = false
): HostView | null {
  for (const output of outputs ?? []) {
    if (output.targetId !== serviceId) continue;
    const host = reportedHost(output);
    if (host) return { host, state: output.simulated === true || rehearsal ? "rehearsal" : "reported" };
  }
  const route = routesFor(manifest, serviceId)[0];
  if (!route) return null;
  const path = route.pathPrefix && route.pathPrefix !== "/" ? route.pathPrefix : "";
  return { host: `${route.host}${path}`, state: rehearsal ? "rehearsal" : "configured" };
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
  outputs?: readonly Output[],
  rehearsal = false
): { text: string; kind: "host" | "source" | "connection"; simulated: boolean; addressState?: AddressState } | null {
  const service = manifest.services.find((s) => s.id === nodeId);
  if (service) {
    const host = primaryHost(manifest, nodeId, outputs, rehearsal);
    if (host) return { text: host.host, kind: "host", simulated: host.state === "rehearsal", addressState: host.state };
    return { text: sourceLabel(service), kind: "source", simulated: false };
  }
  const conn = outputs?.find((o) => o.targetId === nodeId && o.kind === "connection");
  if (!conn) return null;
  const text = stripScheme(conn.value).replace(/^[^@/]*@/, "");
  return { text, kind: "connection", simulated: conn.simulated === true };
}
