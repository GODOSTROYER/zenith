/**
 * The facts a connection panel (screen 13) lists for one binding.
 *
 * Reads `Binding.{from,to,capability,note}`, the endpoint nodes' names and
 * kinds, `Service.port` for `http` bindings, and `bindingEnv()` from
 * `domain/graph.ts` for the variables the binding injects. Ports the model
 * does not store (a database's) are the engine default and say so
 * (`portSource: "default"`). Whether the link is up is not known to any
 * backend — that is the `bindings.test` stub, not a fact here.
 */
import { bindingEnv } from "@/lib/domain/graph";
import type { BindingCapability } from "@/lib/domain/types";
import { asV1, type ManifestGraph } from "./manifest-shape";

export interface BindingEndpoint {
  id: string;
  name: string;
  type: "route" | "service" | "resource" | "unknown";
}

export interface BindingFacts {
  id: string;
  from: BindingEndpoint;
  to: BindingEndpoint;
  capability: BindingCapability;
  /** what the capability grants, in words: "Reads and writes the database" */
  capabilityLabel: string;
  /** a route → service binding is public traffic; everything else stays on the private network */
  network: "Public internet" | "Private network";
  /** "PostgreSQL", "HTTP"… with a port when one is known */
  protocol: { label: string; port?: number; portSource?: "service" | "default" };
  /** variable names injected into `from` (values never leave the server) */
  envKeys: string[];
  note?: string;
}

const CAPABILITY: Record<BindingCapability, { label: string; protocol: string; port?: number }> = {
  sql: { label: "Reads and writes the database", protocol: "PostgreSQL", port: 5432 },
  cache: { label: "Reads and writes the cache", protocol: "Redis", port: 6379 },
  blob: { label: "Reads and writes objects", protocol: "HTTPS (S3 API)", port: 443 },
  queue_publish: { label: "Publishes messages", protocol: "Queue" },
  queue_consume: { label: "Consumes messages", protocol: "Queue" },
  smtp: { label: "Sends email", protocol: "SMTP", port: 587 },
  http: { label: "Sends HTTP requests", protocol: "HTTP" },
};

function endpoint(m: ManifestGraph, nodeId: string): BindingEndpoint {
  const s = m.services.find((x) => x.id === nodeId);
  if (s) return { id: nodeId, name: s.name, type: "service" };
  const r = m.resources.find((x) => x.id === nodeId);
  if (r) return { id: nodeId, name: r.name, type: "resource" };
  const route = m.routes.find((x) => x.id === nodeId);
  if (route) return { id: nodeId, name: route.host, type: "route" };
  return { id: nodeId, name: nodeId, type: "unknown" };
}

/** Everything the model knows about one binding, or `null` for an unknown id. */
export function bindingFacts(manifest: ManifestGraph, bindingId: string): BindingFacts | null {
  const b = manifest.bindings.find((x) => x.id === bindingId);
  if (!b) return null;
  const from = endpoint(manifest, b.from);
  const to = endpoint(manifest, b.to);
  const cap = CAPABILITY[b.capability];

  let protocol: BindingFacts["protocol"] = { label: cap.protocol };
  if (b.capability === "http") {
    const port = manifest.services.find((s) => s.id === b.to)?.port;
    protocol = port ? { label: "HTTP", port, portSource: "service" } : { label: "HTTP" };
  } else if (cap.port) {
    protocol = { label: cap.protocol, port: cap.port, portSource: "default" };
  }

  return {
    id: b.id,
    from,
    to,
    capability: b.capability,
    capabilityLabel: cap.label,
    network: from.type === "route" ? "Public internet" : "Private network",
    protocol,
    envKeys: bindingEnv(asV1(manifest), b).map((e) => e.key),
    ...(b.note ? { note: b.note } : {}),
  };
}

/** Bindings touching `nodeId`, split by direction — the inspector's Connections list. */
export function bindingsOf(manifest: ManifestGraph, nodeId: string): { outgoing: string[]; incoming: string[] } {
  return {
    outgoing: manifest.bindings.filter((b) => b.from === nodeId).map((b) => b.id),
    incoming: manifest.bindings.filter((b) => b.to === nodeId).map((b) => b.id),
  };
}
