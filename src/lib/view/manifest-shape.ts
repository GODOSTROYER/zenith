/**
 * The four application collections every view selector reads.
 *
 * V1 and V2 manifests share these pieces exactly (`resources/manifest-v2.ts`
 * reuses V1's zod schemas), so a selector typed on this shape accepts either
 * version — and the V2-only sections (placement, native, functions…) stay out
 * of a selector's reach until one actually needs them.
 */
import type { Manifest } from "@/lib/domain/types";

export type ManifestGraph = Pick<Manifest, "services" | "resources" | "routes" | "bindings">;

/** `pricing.ts` prices a V1 `Manifest`; this is the same four collections, labelled V1. */
export const asV1 = (m: ManifestGraph): Manifest => ({
  version: 1,
  services: m.services,
  resources: m.resources,
  routes: m.routes,
  bindings: m.bindings,
});

/** Display name of any node: service/resource `name`, route `host`, else the id. */
export function nodeDisplayName(m: ManifestGraph, nodeId: string): string {
  return (
    m.services.find((s) => s.id === nodeId)?.name ??
    m.resources.find((r) => r.id === nodeId)?.name ??
    m.routes.find((r) => r.id === nodeId)?.host ??
    nodeId
  );
}
