import { id, type AnyManifest, type Resource, type Service, type ServiceSize } from "@/lib/domain/types";
import { parseImageRef } from "@/lib/providers/aws/drivers/compute/support/image";
import { uniqueName } from "@/lib/importers/types";
import { catalogItems } from "@/lib/view/service-flows-catalog";

export const TEMPLATE_IDS = ["template-web-app-database", "template-worker-queue"] as const;
export type TemplateId = typeof TEMPLATE_IDS[number];

/** Staging needs an actual OCI image ref, never a URL or an implicit default tag. */
export function validCatalogImage(value: string): boolean {
  try {
    const image = parseImageRef(value);
    return Boolean(image.tag || image.digest);
  } catch {
    return false;
  }
}

/** Assemble an isolated probe or staged template; never fetch a repo/image, attach data, or open a public route. */
export function appendCatalogShape(manifest: AnyManifest, itemId: string, image: string, allocate = id): AnyManifest | undefined {
  const item = catalogItems.find(candidate => candidate.id === itemId);
  if (!item || item.mode === "preview" || itemId === "external-database") return;
  const next = structuredClone(manifest);
  const taken = [...next.services, ...next.resources].map(n => n.name);
  const reserve = (name: string) => {
    const n = uniqueName(name, taken); taken.push(n); return n;
  };
  const service = (name: string, kind: Service["kind"]): Service => ({
    id: allocate(), name: reserve(name), kind, source: { type: "image", image },
    ...(kind === "web" ? { port: 3000 } : {}), ...(kind === "cron" ? { schedule: "0 * * * *" } : {}),
    replicas: 1, size: "small", env: [], ownership: "managed",
  });
  const resource = (name: string, kind: Resource["kind"]): Resource => ({
    id: allocate(), name: reserve(name), kind, size: "small", ownership: "managed",
    config: kind === "postgres" ? { version: "16", storageGb: 20 } : {},
  });
  if (item.mode === "service") {
    next.services.push(service(item.id, item.kind as Service["kind"]));
  } else if (item.mode === "resource") {
    next.resources.push(resource(item.id === "postgresql" ? "postgres" : item.id, item.kind as Resource["kind"]));
  } else {
    const app = itemId === "template-web-app-database";
    const s = service(app ? "web" : "worker", app ? "web" : "worker");
    const r = resource(app ? "postgres" : "queue", app ? "postgres" : "queue");
    next.services.push(s);
    next.resources.push(r);
    next.bindings.push({ id: allocate(), from: s.id, to: r.id, capability: app ? "sql" : "queue_consume", note: `${s.name} uses ${r.name}.` });
  }
  return next;
}

export function resizeInDraft(manifest: AnyManifest, nodeId: string, size: ServiceSize) {
  const next = structuredClone(manifest);
  const node = [...next.services, ...next.resources].find(n => n.id === nodeId && n.ownership === "managed");
  if (!node || ("replicas" in node && node.kind === "static")) return;
  node.size = size;
  return next;
}
