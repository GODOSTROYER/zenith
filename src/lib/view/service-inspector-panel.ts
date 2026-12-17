/**
 * The service panel's routing logic (S6: 11/20, 17, 18, 19, 37), pure so the
 * URL → node → tab mapping is testable without React.
 *
 *   ?panel=service&service=<id>&tab=…    a service node
 *   ?panel=service&resource=<id>&tab=…   a resource node (database, cache…)
 *
 * Services have four tabs (Summary / Configuration / Variables / Scaling).
 * Resources have no env vars of their own and no replicas: Summary and
 * Configuration only. An unknown or missing `tab` falls back to Summary.
 */
import type { Resource, Service } from "@/lib/domain/types";
import type { ManifestGraph } from "./manifest-shape";

export type InspectorTab = "summary" | "configuration" | "variables" | "scaling";

export const INSPECTOR_TAB_LABEL: Record<InspectorTab, string> = {
  summary: "Summary",
  configuration: "Configuration",
  variables: "Variables",
  scaling: "Scaling",
};

export type InspectorTarget =
  | { type: "service"; id: string; service: Service }
  | { type: "resource"; id: string; resource: Resource }
  /** the id is not in the working copy (removed, or a stale link) */
  | { type: "missing"; id: string; key: "service" | "resource" }
  /** neither key was given */
  | { type: "none" };

/**
 * What the panel params point at. `service` wins over `resource` when both are
 * present; a `service=` id that names a resource (an old link) still resolves.
 */
export function resolveInspectorTarget(
  manifest: Pick<ManifestGraph, "services" | "resources">,
  params: Readonly<Record<string, string | undefined>>
): InspectorTarget {
  const key: "service" | "resource" | null = params.service ? "service" : params.resource ? "resource" : null;
  if (!key) return { type: "none" };
  const id = (params[key] ?? "").trim();
  const service = manifest.services.find((s) => s.id === id);
  if (service) return { type: "service", id, service: service as Service };
  const resource = manifest.resources.find((r) => r.id === id);
  if (resource) return { type: "resource", id, resource: resource as Resource };
  return { type: "missing", id, key };
}

/** The tabs a target offers, in the drawn order. */
export function inspectorTabs(target: InspectorTarget): InspectorTab[] {
  if (target.type === "service") return ["summary", "configuration", "variables", "scaling"];
  if (target.type === "resource") return ["summary", "configuration"];
  return [];
}

/** `?tab=` as a tab this target has; Summary otherwise. */
export function normalizeInspectorTab(tab: string | undefined, available: readonly InspectorTab[]): InspectorTab {
  return available.find((t) => t === tab) ?? "summary";
}

/**
 * The params a tab change writes. Summary is the default and drops the key so
 * the URL stays short; every other panel param is kept.
 */
export function tabPatch(tab: InspectorTab): { tab: string | undefined } {
  return { tab: tab === "summary" ? undefined : tab };
}
