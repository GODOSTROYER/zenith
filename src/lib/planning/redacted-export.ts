import type { Manifest } from "@/lib/domain/types";
import { reviewValue } from "@/lib/view/plan-release-redaction";

/** Preview any manifest without showing environment values or resource config values. Never mutate the original. */
export function previewManifest(graph: Manifest): Manifest {
  return reviewValue({
    ...graph,
    services: graph.services.map(service => ({
      ...service,
      env: service.env.map(entry => ({ ...entry, ...(entry.value !== undefined ? { value:"[hidden in preview]" } : {}) })),
    })),
    resources: graph.resources.map(resource => ({ ...resource, config:{} })),
  }) as Manifest;
}
